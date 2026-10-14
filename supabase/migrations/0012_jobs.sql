-- Tarea 13: verificador público, comprobantes, liberación automática, buckets.

create extension if not exists pg_cron;

create or replace function mask_name(p text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select case when nullif(btrim(coalesce(p, '')), '') is null then ''
              else left(btrim(p), 3) || '***' end;
$$;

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
  if p_client_ip is not null and not hit_rate_limit('lookup:ip:' || p_client_ip, 30, interval '1 minute') then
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
  if v_contact is null or not exists (
       select 1 from tickets where raffle_id = p_raffle_id and contact_id = v_contact
         and status in ('reserved', 'in_review')) then
    raise exception using errcode = 'P0001', message = 'no_reserved_tickets';
  end if;

  update tickets set status = 'in_review'
  where raffle_id = p_raffle_id and contact_id = v_contact and status = 'reserved';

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
  v_raffle record;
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

  for v_raffle in
    select raffle_id, array_agg(number order by number) as nums, min(sign) as sign
    from _rel_expired group by raffle_id
  loop
    begin
      perform realtime.send(jsonb_build_object('numbers', to_jsonb(v_raffle.nums), 'sign', v_raffle.sign),
                            'tickets_changed', 'raffle:' || v_raffle.raffle_id, false);
    exception when others then
      null;
    end;
  end loop;
  return v_count;
end;
$$;

create or replace function purge_rate_limits()
returns int
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_count int;
begin
  delete from rate_limits where window_start < now() - interval '1 day';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function mask_name(text), lookup_tickets(uuid, uuid, text, int, text),
  attach_proof(uuid, uuid, text, text), release_expired(), purge_rate_limits() from public, anon, authenticated;
grant execute on function mask_name(text), lookup_tickets(uuid, uuid, text, int, text),
  attach_proof(uuid, uuid, text, text), release_expired(), purge_rate_limits() to service_role;

-- Buckets nuevos (los antiguos `comprobantes`/`publico` no se tocan).
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('proofs', 'proofs', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
       ('public-assets', 'public-assets', true, null, null)
on conflict (id) do nothing;

-- Trabajos programados (cron.schedule con nombre hace upsert).
select cron.schedule('release-expired', '*/5 * * * *', 'select public.release_expired()');
select cron.schedule('purge-rate-limits', '17 3 * * *', 'select public.purge_rate_limits()');
