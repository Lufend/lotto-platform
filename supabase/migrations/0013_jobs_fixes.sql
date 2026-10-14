-- Correcciones tarea 13: (1) attach_proof sin carrera con release_expired; (2) aviso por (rifa, signo).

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
  if length(v_phone) <> 10 or nullif(btrim(coalesce(p_storage_path, '')), '') is null then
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
  return v_count;
end;
$$;

revoke execute on function attach_proof(uuid, uuid, text, text), release_expired() from public, anon, authenticated;
grant execute on function attach_proof(uuid, uuid, text, text), release_expired() to service_role;
