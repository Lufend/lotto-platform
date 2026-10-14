-- Ajustes de la revisión final.

create or replace function lookup_tickets(p_tenant_id uuid, p_raffle_id uuid, p_query text,
                                          p_cursor int default null, p_client_ip text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_digits text := regexp_replace(coalesce(p_query, ''), '\D', '', 'g');
  v_contact uuid;
  v_number int;
  v_items jsonb;
  v_next int;
begin
  if not hit_rate_limit('lookup:ip:' || coalesce(nullif(btrim(p_client_ip), ''), 'unknown'), 30, interval '1 minute') then
    raise exception using errcode = 'P0001', message = 'rate_limited';
  end if;
  if not exists (select 1 from raffles where id = p_raffle_id and tenant_id = p_tenant_id) then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  if v_digits = '' or length(v_digits) > 9 and length(v_digits) <> 10 or p_query ~ '[^0-9\s().+-]' then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  if length(v_digits) = 10 then
    select id into v_contact from contacts where tenant_id = p_tenant_id and phone = v_digits;
    if v_contact is null then
      return jsonb_build_object('items', '[]'::jsonb, 'next_cursor', null);
    end if;
  else
    v_number := v_digits::int;
  end if;

  with nums as (
    select distinct t.number
    from tickets t
    where t.raffle_id = p_raffle_id
      and ((v_contact is not null and t.contact_id = v_contact) or (v_number is not null and t.number = v_number))
      and (p_cursor is null or t.number > p_cursor)
    order by t.number
    limit 501
  ), page as (
    select number from nums order by number limit 500
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'number', t.number, 'sign', t.sign, 'status', t.status, 'extra_numbers', to_jsonb(t.extra_numbers),
           'admin_comment', t.admin_comment,
           'holder', btrim(mask_name(c.name) || ' ' || mask_name(c.last_name)),
           'reserved_at', t.created_at, 'paid_at', t.paid_at) order by t.number, t.sign), '[]'::jsonb),
         case when (select count(*) from nums) > 500 then (select max(number) from page) end
  into v_items, v_next
  from tickets t join page on page.number = t.number join contacts c on c.id = t.contact_id
  where t.raffle_id = p_raffle_id;

  return jsonb_build_object('items', v_items, 'next_cursor', v_next);
end;
$$;

create or replace function attach_proof(p_tenant_id uuid, p_raffle_id uuid, p_phone text, p_storage_path text)
returns uuid
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_phone text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_contact uuid;
  v_moved int;
  v_id uuid;
begin
  if not exists (select 1 from raffles where id = p_raffle_id and tenant_id = p_tenant_id) then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  if length(v_phone) <> 10 or nullif(btrim(coalesce(p_storage_path, '')), '') is null
     or left(p_storage_path, length(p_tenant_id::text || '/' || p_raffle_id::text || '/')) <> p_tenant_id::text || '/' || p_raffle_id::text || '/' then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  if not hit_rate_limit('proof:phone:' || p_tenant_id || ':' || v_phone, 5, interval '10 minutes') then
    raise exception using errcode = 'P0001', message = 'rate_limited';
  end if;
  select id into v_contact from contacts where tenant_id = p_tenant_id and phone = v_phone;
  if v_contact is null then
    raise exception using errcode = 'P0001', message = 'no_reserved_tickets';
  end if;

  -- Primero se toman los candados de fila moviendo a in_review; release_expired los omitirá.
  update tickets set status = 'in_review'
  where raffle_id = p_raffle_id and contact_id = v_contact and status = 'reserved';
  get diagnostics v_moved = row_count;

  if v_moved = 0 then
    -- Reenvío con todo ya en revisión: confirmar bajo candado que siguen existiendo.
    perform 1 from tickets
    where raffle_id = p_raffle_id and contact_id = v_contact and status in ('reserved', 'in_review')
    for share;
    if not found then
      raise exception using errcode = 'P0001', message = 'no_reserved_tickets';
    end if;
  end if;

  insert into payment_proofs(tenant_id, raffle_id, contact_id, storage_path, status)
  values (p_tenant_id, p_raffle_id, v_contact, p_storage_path, 'pending')
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function release_expired()
returns int
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_count int;
  v_grp record;
begin
  create temp table if not exists _rel_expired(raffle_id uuid, sign smallint, number int) on commit drop;
  truncate _rel_expired;

  with del as (
    delete from tickets t
    using reservations r
    where r.id = t.reservation_id and t.status = 'reserved' and r.expires_at < now()
    returning t.*
  ), ins as (
    insert into released_tickets(raffle_id, sign, number, tenant_id, reservation_id, contact_id, seller_id,
                                 status, extra_numbers, admin_comment, paid_at, released_at, released_by, reason)
    select raffle_id, sign, number, tenant_id, reservation_id, contact_id, seller_id,
           status, extra_numbers, admin_comment, paid_at, now(), null, 'expired'
    from del
    returning raffle_id, sign, number
  )
  insert into _rel_expired select * from ins;
  get diagnostics v_count = row_count;

  for v_grp in
    select raffle_id, sign, array_agg(number order by number) as nums
    from _rel_expired group by raffle_id, sign
  loop
    begin
      perform realtime.send(jsonb_build_object('numbers', to_jsonb(v_grp.nums), 'sign', v_grp.sign),
                            'tickets_changed', 'raffle:' || v_grp.raffle_id, false);
    exception when others then
      null;
    end;
  end loop;

  -- Reservas vencidas sin boletos reserved (liberados o en revisión) dejan de ser candidatas.
  update reservations r set expires_at = null
  where r.expires_at < now()
    and not exists (select 1 from tickets t where t.reservation_id = r.id and t.status = 'reserved');

  return v_count;
end;
$$;

create or replace function random_available(p_raffle_id uuid, p_count int, p_sign int default 0)
returns int[]
language plpgsql volatile security definer set search_path = public, pg_temp set work_mem = '64MB'
as $$
declare
  v_start int;
  v_total int;
  v_want int := least(greatest(coalesce(p_count, 0), 0), 1000);
  v_res int[] := '{}';
  v_round int := 0;
  v_taken int;
begin
  select start_from, total_tickets into v_start, v_total from raffles where id = p_raffle_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  if v_want = 0 then return '{}'; end if;

  -- Si al menos 90% está ocupado, el muestreo rinde poco: ir directo al barrido.
  select count(*) into v_taken from tickets
  where raffle_id = p_raffle_id and sign = p_sign
    and number >= v_start and number < v_start + v_total;
  if v_taken * 10 >= v_total * 9 then v_round := 5; end if;

  -- Muestreo por rondas: candidatos aleatorios, sin ocupados ni repetidos.
  while coalesce(array_length(v_res, 1), 0) < v_want and v_round < 5 loop
    v_round := v_round + 1;
    select coalesce(array_agg(c.n), '{}') into v_res
    from (
      select distinct c0.n
      from (
        select v_start + floor(random() * v_total)::int as n
        from generate_series(1, (v_want - coalesce(array_length(v_res, 1), 0)) * 2 + 10)
        union
        select unnest(v_res)
      ) c0
      where not exists (select 1 from tickets t
                        where t.raffle_id = p_raffle_id and t.sign = p_sign and t.number = c0.n)
    ) c;
  end loop;

  if coalesce(array_length(v_res, 1), 0) >= v_want then
    -- recortar al azar si se pasó (el unión puede exceder)
    select array_agg(x) into v_res
    from (select unnest(v_res) as x order by random() limit v_want) q;
    return v_res;
  end if;

  -- Respaldo: casi agotada; barrer disponibles y elegir al azar.
  -- EXECUTE: plan personalizado con valores reales (hash anti-join), mucho más rápido que el plan del plpgsql.
  execute $q$
    select coalesce(array_agg(x), '{}') from (
      select g.n as x
      from generate_series($2, $2 + $3 - 1) as g(n)
      where not exists (select 1 from tickets t
                        where t.raffle_id = $1 and t.sign = $4 and t.number = g.n)
      order by random()
      limit $5
    ) q
  $q$ into v_res using p_raffle_id, v_start, v_total, p_sign, v_want;
  return v_res;
end;
$$;

revoke execute on function lookup_tickets(uuid, uuid, text, int, text), attach_proof(uuid, uuid, text, text),
  release_expired(), random_available(uuid, int, int) from public, anon, authenticated;
grant execute on function lookup_tickets(uuid, uuid, text, int, text), attach_proof(uuid, uuid, text, text),
  release_expired(), random_available(uuid, int, int) to service_role;
