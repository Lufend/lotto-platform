-- Pago por plataforma sin mensajes de WhatsApp (plan 3, tarea 10b; spec §13).
-- 1. admin_review_proof: copia de 0016 con un solo cambio: al rechazar, los boletos vuelven a reserved y sus
--    reservaciones quedan con expires_at = null (sin vencimiento; solo el admin los libera). release_expired
--    (0014) solo libera reservas con expires_at < now(), así que no los toca.
-- 2. lookup_tickets: copia de 0014 con un cambio: la búsqueda por teléfono agrega
--    proofs: [{ status, reject_reason, created_at }] del contacto en esa rifa (máx 10, más reciente primero);
--    por número (o teléfono sin contacto) proofs: []. Sin rutas de Storage, revisor ni datos personales.
-- 3. Índice para leer los comprobantes de un contacto en una rifa (verificador).
-- Firmas, security definer, search_path y grants sin cambios (se repiten abajo).

create index if not exists payment_proofs_contact_raffle_created_idx
  on payment_proofs(contact_id, raffle_id, created_at desc);

-- Rechazar (p_reason obligatorio, ≤ 200; p_items no aplica): proof rejected; boletos in_review → reserved y
-- sus reservas sin vencimiento (expires_at null).
create or replace function admin_review_proof(p_proof_id uuid, p_approve boolean, p_reason text,
                                              p_items jsonb default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_p record;
  v_role text;
  v_seller uuid;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_signs smallint[];
  v_numbers int[];
  v_aff_s smallint[];
  v_aff_n int[];
  v_foreign boolean;
  v_paid int := 0;
  v_returned int := 0;
begin
  select * into v_p from payment_proofs where id = p_proof_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  v_role := auth_role(v_p.tenant_id);
  if v_role is null then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
  if v_role = 'seller' then
    v_seller := auth_seller_id(v_p.tenant_id);
    if v_seller is null or not exists (
      select 1 from reservations r
      where r.contact_id = v_p.contact_id and r.raffle_id = v_p.raffle_id and r.seller_id = v_seller) then
      raise exception using errcode = 'P0001', message = 'forbidden';
    end if;
  end if;

  if v_p.status <> 'pending' or p_approve is null then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  if not p_approve and (v_reason is null or length(v_reason) > 200) then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  if p_items is not null and jsonb_typeof(p_items) <> 'null' then
    if not p_approve then
      raise exception using errcode = 'P0001', message = 'invalid_input';
    end if;
    select * into v_signs, v_numbers from parse_ticket_items(p_items);
  end if;

  -- Boletos afectados, bloqueados en orden fijo.
  select array_agg(x.sign order by x.sign, x.number), array_agg(x.number order by x.sign, x.number),
         coalesce(bool_or(x.seller_id is distinct from v_seller), false)
  into v_aff_s, v_aff_n, v_foreign
  from (
    select t.sign, t.number, t.seller_id
    from tickets t
    where t.raffle_id = v_p.raffle_id and t.contact_id = v_p.contact_id and t.status = 'in_review'
      and (v_numbers is null
           or exists (select 1 from unnest(v_signs, v_numbers) i(s, n) where i.s = t.sign and i.n = t.number))
    order by t.sign, t.number
    for update of t
  ) x;
  if v_role = 'seller' and v_foreign then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;

  if p_approve then
    update tickets t set status = 'paid', paid_at = now()
    from unnest(coalesce(v_aff_s, '{}'), coalesce(v_aff_n, '{}')) i(s, n)
    where t.raffle_id = v_p.raffle_id and t.sign = i.s and t.number = i.n;
    get diagnostics v_paid = row_count;
    update payment_proofs set status = 'approved', reviewed_by = auth.uid(), reviewed_at = now()
    where id = p_proof_id;
  else
    update tickets t set status = 'reserved'
    from unnest(coalesce(v_aff_s, '{}'), coalesce(v_aff_n, '{}')) i(s, n)
    where t.raffle_id = v_p.raffle_id and t.sign = i.s and t.number = i.n;
    get diagnostics v_returned = row_count;
    update reservations r
    set expires_at = null
    where r.id in (select t.reservation_id from tickets t
                   join unnest(coalesce(v_aff_s, '{}'), coalesce(v_aff_n, '{}')) i(s, n)
                     on t.sign = i.s and t.number = i.n
                   where t.raffle_id = v_p.raffle_id);
    update payment_proofs set status = 'rejected', reject_reason = v_reason, reviewed_by = auth.uid(),
                              reviewed_at = now()
    where id = p_proof_id;
  end if;

  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_p.tenant_id, auth.uid(), 'review_proof', 'payment_proof', p_proof_id::text,
          jsonb_build_object('approve', p_approve, 'paid', v_paid, 'returned', v_returned,
                             'raffle_id', v_p.raffle_id,
                             'items', coalesce((select jsonb_agg(jsonb_build_object('number', n, 'sign', s))
                                                from unnest(v_aff_s, v_aff_n) u(s, n)), '[]'),
                             'reason', v_reason));
  perform notify_tickets_changed(v_p.raffle_id, v_aff_s, v_aff_n);
  return jsonb_build_object('paid', v_paid, 'returned', v_returned);
end;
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
  v_proofs jsonb := '[]'::jsonb;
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
      return jsonb_build_object('items', '[]'::jsonb, 'next_cursor', null, 'proofs', '[]'::jsonb);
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

  -- Comprobantes del contacto en la rifa (solo estado, motivo y fecha; sin rutas ni revisor).
  if v_contact is not null then
    select coalesce(jsonb_agg(jsonb_build_object('status', p.status, 'reject_reason', p.reject_reason,
                                                 'created_at', p.created_at) order by p.created_at desc, p.id), '[]'::jsonb)
    into v_proofs
    from (select status, reject_reason, created_at, id
          from payment_proofs
          where tenant_id = p_tenant_id and raffle_id = p_raffle_id and contact_id = v_contact
          order by created_at desc, id
          limit 10) p;
  end if;

  return jsonb_build_object('items', v_items, 'next_cursor', v_next, 'proofs', v_proofs);
end;
$$;

revoke execute on function admin_review_proof(uuid, boolean, text, jsonb) from public, anon;
grant execute on function admin_review_proof(uuid, boolean, text, jsonb) to authenticated;

revoke execute on function lookup_tickets(uuid, uuid, text, int, text) from public, anon, authenticated;
grant execute on function lookup_tickets(uuid, uuid, text, int, text) to service_role;
