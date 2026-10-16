-- Ronda final de correcciones del plan 3 (panel).
-- Las funciones copiadas son copias exactas de su última versión con solo los cambios indicados;
-- firmas, security definer, search_path y grants sin cambios (se repiten abajo).
--
-- 1. payment_proofs.status admite 'closed': comprobante pendiente que quedó sin boletos en revisión
--    (sus boletos se pagaron, liberaron o vencieron por otra vía). close_orphan_proofs (interno, sin EXECUTE)
--    cierra los pendientes de esos contactos en la rifa (reviewed_at = now(), reviewed_by = actor o null).
--    Lo llaman: admin_mark_paid (copia de 0016), admin_release (copia de 0016), admin_review_proof al aprobar
--    (copia de 0019) y release_expired (copia de 0014; tabla temporal renombrada para llevar contact_id).
--    lookup_tickets (copia de 0019) omite los 'closed' en proofs. admin_list_proofs (copia de 0016) acepta
--    p_status 'closed' y expected_total = Σ por reservación de price_for(rifa, boletos in_review del contacto
--    en esa reservación) (misma regla por reservación que admin_dashboard).
-- 2. admin_export_tickets (nueva): exportación por llave (number, sign) sin conteo, ≤ 1000 por página, mismos
--    filtros, alcance por rol/vendedor y forma de item que admin_list_tickets. Índice (raffle_id, number, sign).
-- 3. reserve_tickets_internal (copia de 0018): lee la rifa con FOR KEY SHARE en el paso 2b.
--    Nota sobre el comentario de admin_upsert_raffle en 0017: el insert de boletos sí toma FOR KEY SHARE (FK),
--    pero DESPUÉS de que el apartado ya leyó y validó la forma de la rifa (total_tickets, dígitos, etc.); un
--    cambio de forma podía colarse entre esa lectura y el insert. Desde 0021 el candado se toma al leer la rifa,
--    así que admin_upsert_raffle (FOR UPDATE) espera al apartado o el apartado ve la forma nueva.
-- 4. admin_update_contact (copia de 0017): nombre y apellido ≤ 100 (igual que el apartado).
-- 5. admin_remove_member (nueva): baja atómica de un miembro admin/seller del cliente (bloquea los admins
--    del cliente FOR UPDATE; rechaza quitarse a sí mismo y al último admin; audit).

alter table payment_proofs drop constraint payment_proofs_status_check;
alter table payment_proofs add constraint payment_proofs_status_check
  check (status in ('pending', 'approved', 'rejected', 'closed'));

create index if not exists tickets_raffle_number_sign_idx on tickets(raffle_id, number, sign);

-- Cierra los comprobantes pendientes de p_contacts en la rifa si ya no tienen boletos en revisión.
create or replace function close_orphan_proofs(p_raffle_id uuid, p_contacts uuid[], p_actor uuid)
returns int
language plpgsql
volatile
set search_path = public, pg_temp
as $$
declare
  v_n int;
begin
  if p_contacts is null or cardinality(p_contacts) = 0 then
    return 0;
  end if;
  update payment_proofs pp
  set status = 'closed', reviewed_at = now(), reviewed_by = p_actor
  where pp.raffle_id = p_raffle_id and pp.contact_id = any(p_contacts) and pp.status = 'pending'
    and not exists (select 1 from tickets t
                    where t.raffle_id = p_raffle_id and t.contact_id = pp.contact_id and t.status = 'in_review');
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

revoke execute on function close_orphan_proofs(uuid, uuid[], uuid) from public, anon, authenticated, service_role;

-- admin_mark_paid (copia de 0016): cierra comprobantes huérfanos de los contactos afectados.
create or replace function admin_mark_paid(p_raffle_id uuid, p_items jsonb)
returns int
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_ctx record;
  v_signs smallint[];
  v_numbers int[];
  v_count int;
  v_ch_s smallint[];
  v_ch_n int[];
  v_items jsonb;
  v_contacts uuid[];
begin
  select * into v_ctx from panel_raffle_access(p_raffle_id, true);
  select * into v_signs, v_numbers from parse_ticket_items(p_items);
  perform panel_lock_items(p_raffle_id, v_signs, v_numbers, v_ctx.o_seller);

  with upd as (
    update tickets t set status = 'paid', paid_at = now()
    from unnest(v_signs, v_numbers) i(s, n)
    where t.raffle_id = p_raffle_id and t.sign = i.s and t.number = i.n and t.status in ('reserved', 'in_review')
    returning t.sign, t.number, t.contact_id
  )
  select count(*), array_agg(sign), array_agg(number),
         coalesce(jsonb_agg(jsonb_build_object('number', number, 'sign', sign)), '[]'),
         array_agg(distinct contact_id)
  into v_count, v_ch_s, v_ch_n, v_items, v_contacts
  from upd;
  perform close_orphan_proofs(p_raffle_id, v_contacts, auth.uid());

  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_ctx.o_tenant, auth.uid(), 'mark_paid', 'raffle', p_raffle_id::text,
          jsonb_build_object('count', v_count, 'items', v_items));
  perform notify_tickets_changed(p_raffle_id, v_ch_s, v_ch_n);
  return v_count;
end;
$$;

-- admin_release (copia de 0016): cierra comprobantes huérfanos de los contactos afectados.
create or replace function admin_release(p_raffle_id uuid, p_items jsonb, p_reason text)
returns int
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_ctx record;
  v_signs smallint[];
  v_numbers int[];
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_count int;
  v_ch_s smallint[];
  v_ch_n int[];
  v_items jsonb;
  v_contacts uuid[];
begin
  select * into v_ctx from panel_raffle_access(p_raffle_id, false);
  if v_reason is null or length(v_reason) > 200 then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  select * into v_signs, v_numbers from parse_ticket_items(p_items);
  perform panel_lock_items(p_raffle_id, v_signs, v_numbers, null);

  if exists (select 1 from tickets t join unnest(v_signs, v_numbers) i(s, n) on t.sign = i.s and t.number = i.n
             where t.raffle_id = p_raffle_id and t.status = 'paid') then
    raise exception using errcode = 'P0001', message = 'ticket_paid';
  end if;

  with del as (
    delete from tickets t
    using unnest(v_signs, v_numbers) i(s, n)
    where t.raffle_id = p_raffle_id and t.sign = i.s and t.number = i.n
    returning t.*
  ), ins as (
    insert into released_tickets(raffle_id, sign, number, tenant_id, reservation_id, contact_id, seller_id,
                                 status, extra_numbers, admin_comment, paid_at, released_at, released_by, reason)
    select raffle_id, sign, number, tenant_id, reservation_id, contact_id, seller_id,
           status, extra_numbers, admin_comment, paid_at, now(), auth.uid(), v_reason
    from del
    returning sign, number, contact_id
  )
  select count(*), array_agg(sign), array_agg(number),
         coalesce(jsonb_agg(jsonb_build_object('number', number, 'sign', sign)), '[]'),
         array_agg(distinct contact_id)
  into v_count, v_ch_s, v_ch_n, v_items, v_contacts
  from ins;
  perform close_orphan_proofs(p_raffle_id, v_contacts, auth.uid());

  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_ctx.o_tenant, auth.uid(), 'release', 'raffle', p_raffle_id::text,
          jsonb_build_object('count', v_count, 'items', v_items, 'reason', v_reason));
  perform notify_tickets_changed(p_raffle_id, v_ch_s, v_ch_n);
  return v_count;
end;
$$;

-- admin_review_proof (copia de 0019): al aprobar, cierra los otros pendientes si no quedan boletos en revisión.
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
    perform close_orphan_proofs(v_p.raffle_id, array[v_p.contact_id], auth.uid());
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

-- release_expired (copia de 0014): cierra comprobantes huérfanos de los contactos con boletos liberados.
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
  create temp table if not exists _rel_expired_c(raffle_id uuid, sign smallint, number int, contact_id uuid)
    on commit drop;
  truncate _rel_expired_c;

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
    returning raffle_id, sign, number, contact_id
  )
  insert into _rel_expired_c select * from ins;
  get diagnostics v_count = row_count;

  for v_grp in
    select raffle_id, sign, array_agg(number order by number) as nums
    from _rel_expired_c group by raffle_id, sign
  loop
    begin
      perform realtime.send(jsonb_build_object('numbers', to_jsonb(v_grp.nums), 'sign', v_grp.sign),
                            'tickets_changed', 'raffle:' || v_grp.raffle_id, false);
    exception when others then
      null;
    end;
  end loop;

  -- Comprobantes pendientes de contactos que quedaron sin boletos en revisión → closed (sin revisor).
  for v_grp in
    select raffle_id, array_agg(distinct contact_id) as contacts
    from _rel_expired_c group by raffle_id
  loop
    perform close_orphan_proofs(v_grp.raffle_id, v_grp.contacts, null);
  end loop;

  -- Reservas vencidas sin boletos reserved (liberados o en revisión) dejan de ser candidatas.
  update reservations r set expires_at = null
  where r.expires_at < now()
    and not exists (select 1 from tickets t where t.reservation_id = r.id and t.status = 'reserved');

  return v_count;
end;
$$;

-- lookup_tickets (copia de 0019): proofs omite los 'closed'.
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
            and status <> 'closed'
          order by created_at desc, id
          limit 10) p;
  end if;

  return jsonb_build_object('items', v_items, 'next_cursor', v_next, 'proofs', v_proofs);
end;
$$;

-- admin_list_proofs (copia de 0016): estado 'closed' y expected_total por reservación.
create or replace function admin_list_proofs(p_tenant_id uuid, p_status text, p_offset int, p_limit int)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_role text;
  v_seller uuid;
  v_status text := nullif(p_status, '');
  v_offset int := coalesce(p_offset, 0);
  v_limit int := coalesce(p_limit, 50);
  v_out jsonb;
begin
  if p_tenant_id is null then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  v_role := auth_role(p_tenant_id);
  if v_role is null then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
  if v_role = 'seller' then
    v_seller := auth_seller_id(p_tenant_id);
    if v_seller is null then
      raise exception using errcode = 'P0001', message = 'forbidden';
    end if;
  end if;
  if (v_status is not null and v_status not in ('pending', 'approved', 'rejected', 'closed'))
     or v_offset < 0 or v_limit < 1 or v_limit > 200 then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  with f as (
    select pp.id, pp.raffle_id, r.code as raffle_code, pp.contact_id, c.phone, c.name, c.last_name,
           pp.storage_path, pp.status, pp.reject_reason, pp.created_at
    from payment_proofs pp
    join raffles r on r.id = pp.raffle_id
    join contacts c on c.id = pp.contact_id
    where pp.tenant_id = p_tenant_id
      and (v_status is null or pp.status = v_status)
      and (v_seller is null or exists (
        select 1 from reservations rv
        where rv.contact_id = pp.contact_id and rv.raffle_id = pp.raffle_id and rv.seller_id = v_seller))
  ), page as (
    select * from f order by created_at desc, id offset v_offset limit v_limit
  )
  select jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(to_jsonb(p) || jsonb_build_object(
               'tickets', coalesce((select jsonb_agg(jsonb_build_object('number', t.number, 'sign', t.sign,
                                                                        'status', t.status)
                                                     order by t.sign, t.number)
                                    from tickets t
                                    where t.raffle_id = p.raffle_id and t.contact_id = p.contact_id
                                      and (v_seller is null or t.seller_id = v_seller)), '[]'),
               'expected_total', (
                 select coalesce(sum(price_for(p.raffle_id, g.n)), 0)
                 from (select count(*)::int as n from tickets t
                       where t.raffle_id = p.raffle_id and t.contact_id = p.contact_id and t.status = 'in_review'
                         and (v_seller is null or t.seller_id = v_seller)
                       group by t.reservation_id) g))
             order by p.created_at desc, p.id)
      from page p), '[]'),
    'total', (select count(*) from f))
  into v_out;
  return v_out;
end;
$$;

-- Exportación por llave (number, sign); p_after_number/p_after_sign ambos nulos (primera página) o ambos
-- presentes; p_limit 1–1000 (null = 1000). Devuelve { items } sin total.
create or replace function admin_export_tickets(p_raffle_id uuid, p_filters jsonb, p_after_number int,
                                                p_after_sign int, p_limit int)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_ctx record;
  v_f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_status text;
  v_seller uuid;
  v_source text;
  v_q text;
  v_digits text;
  v_phone text;
  v_number int;
  v_pat text;
  v_limit int := coalesce(p_limit, 1000);
  v_out jsonb;
begin
  select * into v_ctx from panel_raffle_access(p_raffle_id, true);
  if jsonb_typeof(v_f) <> 'object' or v_limit < 1 or v_limit > 1000
     or (p_after_number is null) <> (p_after_sign is null) then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  v_status := nullif(v_f->>'status', '');
  v_source := nullif(v_f->>'source', '');
  if (v_status is not null and v_status not in ('reserved', 'in_review', 'paid'))
     or (v_source is not null and v_source not in ('t', 'f', 'n', 'v')) then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  begin
    v_seller := nullif(v_f->>'seller_id', '')::uuid;
  exception when others then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end;
  v_q := nullif(btrim(coalesce(v_f->>'q', '')), '');
  if v_q is not null then
    v_digits := regexp_replace(v_q, '\D', '', 'g');
    if v_q ~ '^[0-9\s().+-]+$' and length(v_digits) = 10 then
      v_phone := v_digits;
    elsif v_q ~ '^[0-9]{1,9}$' then
      v_number := v_q::int;
    elsif length(v_q) > 100 then
      raise exception using errcode = 'P0001', message = 'invalid_input';
    else
      v_pat := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    end if;
  end if;

  select coalesce(jsonb_agg(to_jsonb(p) order by p.number, p.sign), '[]')
  into v_out
  from (
    select t.number, t.sign, t.status, c.name, c.last_name, c.phone, c.state, t.seller_id, s.name as seller_name,
           r.source, r.folio, t.created_at as reserved_at, t.paid_at, t.admin_comment, t.extra_numbers,
           t.reservation_id, t.contact_id
    from tickets t
    join contacts c on c.id = t.contact_id
    join reservations r on r.id = t.reservation_id
    left join sellers s on s.id = t.seller_id
    where t.raffle_id = p_raffle_id
      and (p_after_number is null or (t.number, t.sign) > (p_after_number, p_after_sign))
      and (v_ctx.o_seller is null or t.seller_id = v_ctx.o_seller)
      and (v_status is null or t.status = v_status)
      and (v_seller is null or t.seller_id = v_seller)
      and (v_source is null or r.source = v_source)
      and (v_phone is null or c.phone = v_phone)
      and (v_number is null or t.number = v_number)
      and (v_pat is null or c.name ilike v_pat or c.last_name ilike v_pat
           or (coalesce(c.name, '') || ' ' || coalesce(c.last_name, '')) ilike v_pat)
    order by t.number, t.sign
    limit v_limit
  ) p;
  return jsonb_build_object('items', v_out);
end;
$$;

-- reserve_tickets_internal (copia de 0018): FOR KEY SHARE sobre la rifa al leerla (paso 2b).
create or replace function reserve_tickets_internal(p_payload jsonb, p_client_ip text, p_apply_limits boolean,
                                                    p_seller_id uuid default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_ip text := coalesce(nullif(btrim(p_client_ip), ''), 'unknown');
  v_key uuid;
  v_raffle_id uuid;
  v_tenant_check uuid;
  v_result jsonb;
  v_r record;
  v_phone text;
  v_name text;
  v_last_name text;
  v_state text;
  v_source text;
  v_sign int;
  v_sign_j jsonb;
  v_numbers int[];
  v_n_count int;
  v_bad boolean;
  v_contact_id uuid;
  v_blocked boolean;
  v_seller_id uuid;
  v_seller_phone text;
  v_letters text;
  v_folio text;
  v_res_id uuid;
  v_ok int[];
  v_pending int[];
  v_cand int[];
  v_done int[];
  v_new_rep int[];
  v_rep_numbers int[] := '{}';
  v_replaced jsonb := '[]';
  v_new_pairs jsonb;
  v_round int;
  v_extra jsonb;
  v_total numeric;
  v_prev jsonb;
  v_hit record;
begin
  -- 0. Forma mínima del payload.
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  begin
    v_key := (p_payload->>'idempotency_key')::uuid;
    v_raffle_id := (p_payload->>'raffle_id')::uuid;
    v_tenant_check := (p_payload->>'tenant_id')::uuid;
  exception when others then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end;
  if v_key is null or v_raffle_id is null or v_tenant_check is null then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  v_phone := regexp_replace(coalesce(p_payload->>'phone', ''), '\D', '', 'g');
  if length(v_phone) <> 10 then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  -- 1. Idempotencia acotada: solo se repite el resultado si la llave pertenece a la misma
  --    rifa, tenant y teléfono; cualquier otro uso de la llave → invalid_input sin datos.
  select r.result, r.raffle_id, r.tenant_id, c.phone into v_hit
  from reservations r join contacts c on c.id = r.contact_id
  where r.idempotency_key = v_key;
  if found then
    if v_hit.raffle_id = v_raffle_id and v_hit.tenant_id = v_tenant_check and v_hit.phone = v_phone then
      return v_hit.result;
    end if;
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  -- 2a. Límite por IP (omitido con p_apply_limits = false).
  if p_apply_limits then
    if not hit_rate_limit('reserve:ip:' || v_ip, 10, interval '1 minute') then
      raise exception using errcode = 'P0001', message = 'rate_limited';
    end if;
  end if;

  -- 2b. Rifa (y tenant) existentes.
  select r.id, r.tenant_id, r.total_tickets, r.digits, r.start_from, r.draw_date, r.date_mode,
         r.is_active, r.is_ready_for_sale, r.opportunity_type, r.opportunity_offsets, r.is_sign,
         r.reservation_minutes, r.max_per_reservation, r.currency,
         t.status as tenant_status, t.settings, t.allowed_states, t.primary_phone
  into v_r
  from raffles r join tenants t on t.id = r.tenant_id
  where r.id = v_raffle_id
  for key share of r;
  if not found or v_tenant_check <> v_r.tenant_id then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;

  -- 2c. Límite por teléfono (ya normalizado; omitido con p_apply_limits = false).
  if p_apply_limits then
    if not hit_rate_limit('reserve:phone:' || v_r.tenant_id || ':' || v_phone, 5, interval '1 minute') then
      raise exception using errcode = 'P0001', message = 'rate_limited';
    end if;
  end if;

  -- 2c'. Vendedor forzado: debe pertenecer al tenant de la rifa.
  if p_seller_id is not null
     and not exists (select 1 from sellers where id = p_seller_id and tenant_id = v_r.tenant_id) then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  -- 2d. Rifa abierta.
  if v_r.tenant_status <> 'active' or not v_r.is_active or not v_r.is_ready_for_sale
     or (v_r.date_mode = 'DATE' and v_r.draw_date < now()) then
    raise exception using errcode = 'P0001', message = 'closed';
  end if;

  -- 2e. Números: arreglo de enteros, en rango, sin duplicados, ≤ max_per_reservation.
  if jsonb_typeof(p_payload->'numbers') is distinct from 'array'
     or jsonb_array_length(p_payload->'numbers') = 0
     or jsonb_array_length(p_payload->'numbers') > v_r.max_per_reservation then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  select bool_or(case when jsonb_typeof(e) <> 'number' then true
                      else (e #>> '{}')::numeric <> trunc((e #>> '{}')::numeric)
                        or (e #>> '{}')::numeric < v_r.start_from
                        or (e #>> '{}')::numeric >= v_r.start_from + v_r.total_tickets end)
  into v_bad
  from jsonb_array_elements(p_payload->'numbers') e;
  if v_bad then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  select array_agg((e #>> '{}')::numeric::int order by i), count(distinct (e #>> '{}')::numeric::int)
  into v_numbers, v_n_count
  from jsonb_array_elements(p_payload->'numbers') with ordinality x(e, i);
  if v_n_count <> cardinality(v_numbers) then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  -- 2f. Datos del contacto, estado permitido, origen.
  v_name := nullif(btrim(p_payload->>'name'), '');
  v_last_name := nullif(btrim(p_payload->>'last_name'), '');
  v_state := nullif(upper(btrim(p_payload->>'state')), '');
  v_source := p_payload->>'source';
  if v_name is null or length(v_name) > 100 or length(coalesce(v_last_name, '')) > 100
     or length(coalesce(v_state, '')) > 100
     or (v_source is not null and v_source not in ('t', 'f', 'n', 'v')) then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  if coalesce(cardinality(v_r.allowed_states), 0) > 0
     and (v_state is null or not exists (select 1 from unnest(v_r.allowed_states) s where upper(s) = v_state)) then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  -- 2g. Signo: 1–12 si la rifa es por signo; si no, null/0 (se guarda 0).
  v_sign_j := p_payload->'sign';
  if v_r.is_sign then
    if (case when jsonb_typeof(v_sign_j) is distinct from 'number' then true
             else (v_sign_j #>> '{}')::numeric not in (1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12) end) then
      raise exception using errcode = 'P0001', message = 'invalid_input';
    end if;
    v_sign := (v_sign_j #>> '{}')::numeric::int;
  else
    if (case when v_sign_j is null or jsonb_typeof(v_sign_j) = 'null' then false
             when jsonb_typeof(v_sign_j) <> 'number' then true
             else (v_sign_j #>> '{}')::numeric <> 0 end) then
      raise exception using errcode = 'P0001', message = 'invalid_input';
    end if;
    v_sign := 0;
  end if;

  -- 3. Upsert del contacto; bloqueado → error (revierte el upsert).
  insert into contacts(tenant_id, phone, name, last_name, state)
  values (v_r.tenant_id, v_phone, v_name, v_last_name, v_state)
  on conflict (tenant_id, phone) do update
    set name = excluded.name, last_name = excluded.last_name, state = excluded.state
  returning id, blocked into v_contact_id, v_blocked;
  if v_blocked then
    raise exception using errcode = 'P0001', message = 'blocked';
  end if;

  -- 4. Vendedor forzado o por rotación; si no hay, teléfono principal del tenant.
  v_seller_id := coalesce(p_seller_id, pick_seller(v_r.tenant_id, v_raffle_id, now()));
  select phone into v_seller_phone from sellers where id = v_seller_id;
  v_seller_phone := coalesce(v_seller_phone, v_r.primary_phone);

  -- 5. Reserva (folio = 4 letras del nombre + 6 dígitos). La unique de idempotency_key
  --    serializa llamadas concurrentes con la misma llave.
  v_letters := regexp_replace(upper(translate(v_name, 'ÁÉÍÓÚÜáéíóúü', 'AEIOUUaeiouu')), '[^A-ZÑ]', '', 'g');
  v_folio := rpad(left(v_letters, 4), 4, 'X') || lpad((floor(random() * 999998) + 1)::text, 6, '0');
  begin
    insert into reservations(tenant_id, raffle_id, contact_id, seller_id, folio, source, sign,
                             idempotency_key, expires_at)
    values (v_r.tenant_id, v_raffle_id, v_contact_id, v_seller_id, v_folio, v_source,
            case when v_r.is_sign then v_sign end, v_key,
            case when v_r.reservation_minutes is not null
                 then now() + v_r.reservation_minutes * interval '1 minute' end)
    returning id into v_res_id;
  exception when unique_violation then
    select r.result, r.raffle_id, r.tenant_id, c.phone into v_hit
    from reservations r join contacts c on c.id = r.contact_id
    where r.idempotency_key = v_key;
    if not found then raise; end if;
    if v_hit.raffle_id = v_raffle_id and v_hit.tenant_id = v_tenant_check and v_hit.phone = v_phone then
      return v_hit.result;
    end if;
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end;

  -- 6. Boletos pedidos (orden ascendente para reducir esperas cruzadas).
  with ins as (
    insert into tickets(raffle_id, sign, number, tenant_id, reservation_id, contact_id, seller_id,
                        status, extra_numbers)
    select v_raffle_id, v_sign, n, v_r.tenant_id, v_res_id, v_contact_id, v_seller_id, 'reserved',
           extra_numbers(n, v_r.opportunity_offsets, v_r.opportunity_type, v_r.digits)
    from unnest(v_numbers) n
    order by n
    on conflict do nothing
    returning number
  )
  select coalesce(array_agg(number order by number), '{}') into v_ok from ins;

  select coalesce(array_agg(n order by i), '{}') into v_pending
  from unnest(v_numbers) with ordinality x(n, i)
  where n <> all(v_ok);

  -- 7. Reemplazo de tomados (hasta 3 rondas) salvo replace_taken_numbers = false.
  --    El panel (admin_manual_reserve) pasa no_replace = true: los tomados quedan en rejected.
  if (v_r.settings->'replace_taken_numbers') is distinct from 'false'::jsonb
     and (p_payload->'no_replace') is distinct from 'true'::jsonb then
    for v_round in 1 .. 3 loop
      exit when cardinality(v_pending) = 0;
      v_cand := random_available(v_raffle_id, cardinality(v_pending), v_sign);
      exit when coalesce(cardinality(v_cand), 0) = 0;
      with pairs as (
        select p.orig, c.cand
        from unnest(v_pending) with ordinality p(orig, i)
        join unnest(v_cand) with ordinality c(cand, i) using (i)
      ), ins as (
        insert into tickets(raffle_id, sign, number, tenant_id, reservation_id, contact_id, seller_id,
                            status, extra_numbers)
        select v_raffle_id, v_sign, cand, v_r.tenant_id, v_res_id, v_contact_id, v_seller_id, 'reserved',
               extra_numbers(cand, v_r.opportunity_offsets, v_r.opportunity_type, v_r.digits)
        from pairs
        order by cand
        on conflict do nothing
        returning number
      )
      select coalesce(array_agg(p.orig), '{}'), coalesce(array_agg(p.cand), '{}'),
             coalesce(jsonb_agg(jsonb_build_object('original', p.orig, 'replacement', p.cand)), '[]')
      into v_done, v_new_rep, v_new_pairs
      from pairs p join ins on ins.number = p.cand;

      v_replaced := v_replaced || v_new_pairs;
      v_rep_numbers := v_rep_numbers || v_new_rep;
      select coalesce(array_agg(n order by i), '{}') into v_pending
      from unnest(v_pending) with ordinality x(n, i)
      where n <> all(v_done);
    end loop;
  end if;

  select coalesce(jsonb_agg(case when v_r.is_sign then jsonb_build_object('number', t.number, 'sign', t.sign)
                                 else jsonb_build_object('number', t.number) end
                            order by t.sign, t.number), '[]')
  into v_prev
  from tickets t
  where t.raffle_id = v_raffle_id and t.contact_id = v_contact_id and t.status = 'reserved'
    and t.reservation_id <> v_res_id;

  -- 10. Nada apartado: borrar la reserva y devolver todo como rechazado (no se guarda).
  if cardinality(v_ok) + cardinality(v_rep_numbers) = 0 then
    delete from reservations where id = v_res_id;
    return jsonb_build_object(
      'reservation_id', null, 'folio', null, 'ok', '[]'::jsonb, 'replaced', '[]'::jsonb,
      'rejected', to_jsonb(v_pending), 'extra_numbers', '{}'::jsonb, 'total', 0,
      'currency', v_r.currency, 'seller_phone', v_seller_phone, 'previous_unpaid', v_prev);
  end if;

  -- 8. Oportunidades y total por paquetes sobre ok + replaced.
  select coalesce(jsonb_object_agg(t.number::text, to_jsonb(t.extra_numbers)), '{}')
  into v_extra
  from tickets t where t.reservation_id = v_res_id;
  v_total := price_for(v_raffle_id, cardinality(v_ok) + cardinality(v_rep_numbers));

  v_result := jsonb_build_object(
    'reservation_id', v_res_id, 'folio', v_folio,
    'ok', to_jsonb(v_ok), 'replaced', v_replaced, 'rejected', to_jsonb(v_pending),
    'extra_numbers', v_extra, 'total', v_total, 'currency', v_r.currency,
    'seller_phone', v_seller_phone, 'previous_unpaid', v_prev);
  update reservations set total = v_total, result = v_result where id = v_res_id;

  -- 9. Broadcast Realtime; un fallo nunca rompe el apartado.
  begin
    perform realtime.send(jsonb_build_object('numbers', to_jsonb(v_ok || v_rep_numbers), 'sign', v_sign),
                          'tickets_changed', 'raffle:' || v_raffle_id, false);
  exception when others then
    null;
  end;

  return v_result;
end;
$$;

-- admin_update_contact (copia de 0017): nombre y apellido ≤ 100.
create or replace function admin_update_contact(p_contact_id uuid, p_name text, p_last_name text, p_state text)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant uuid;
  v_name text := upper(btrim(coalesce(p_name, '')));
  v_last_name text := nullif(upper(btrim(coalesce(p_last_name, ''))), '');
  v_state text := nullif(upper(btrim(coalesce(p_state, ''))), '');
begin
  select tenant_id into v_tenant from contacts where id = p_contact_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  perform panel_tenant_admin(v_tenant);
  if v_name = '' or length(v_name) > 100 then
    perform panel_invalid('name');
  end if;
  if length(coalesce(v_last_name, '')) > 100 then
    perform panel_invalid('last_name');
  end if;
  if length(coalesce(v_state, '')) > 60 then
    perform panel_invalid('state');
  end if;
  update contacts set name = v_name, last_name = v_last_name, state = v_state where id = p_contact_id;
  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_tenant, auth.uid(), 'update_contact', 'contact', p_contact_id::text, '{}'::jsonb);
end;
$$;

-- Solo admin/superadmin del cliente del miembro. Superadmins (tenant_id nulo) → not_found.
-- Candado FOR UPDATE sobre los admins del cliente (orden fijo) antes de contar: dos bajas concurrentes se
-- serializan y nunca dejan al cliente sin administrador. Errores: invalid_input DETAIL 'self' / 'last_admin'.
create or replace function admin_remove_member(p_member_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_m record;
begin
  select id, tenant_id, user_id, role into v_m from members where id = p_member_id;
  if not found or v_m.tenant_id is null or v_m.role not in ('admin', 'seller') then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  perform panel_tenant_admin(v_m.tenant_id);

  perform 1 from members where tenant_id = v_m.tenant_id and role = 'admin' order by id for update;
  select id, tenant_id, user_id, role into v_m from members where id = p_member_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  -- El actor pudo perder su acceso mientras esperaba el candado.
  perform panel_tenant_admin(v_m.tenant_id);
  if v_m.user_id = auth.uid() then
    perform panel_invalid('self');
  end if;
  if v_m.role = 'admin'
     and (select count(*) from members where tenant_id = v_m.tenant_id and role = 'admin') <= 1 then
    perform panel_invalid('last_admin');
  end if;

  delete from members where id = p_member_id;
  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_m.tenant_id, auth.uid(), 'remove_member', 'member', p_member_id::text,
          jsonb_build_object('role', v_m.role));
end;
$$;

-- Privilegios ------------------------------------------------------------------------------------
revoke execute on function
  admin_mark_paid(uuid, jsonb), admin_release(uuid, jsonb, text), admin_review_proof(uuid, boolean, text, jsonb),
  admin_list_proofs(uuid, text, int, int), admin_update_contact(uuid, text, text, text),
  admin_export_tickets(uuid, jsonb, int, int, int), admin_remove_member(uuid)
  from public, anon;
grant execute on function
  admin_mark_paid(uuid, jsonb), admin_release(uuid, jsonb, text), admin_review_proof(uuid, boolean, text, jsonb),
  admin_list_proofs(uuid, text, int, int), admin_update_contact(uuid, text, text, text),
  admin_export_tickets(uuid, jsonb, int, int, int), admin_remove_member(uuid)
  to authenticated;

revoke execute on function release_expired() from public, anon, authenticated;
grant execute on function release_expired() to service_role;

revoke execute on function lookup_tickets(uuid, uuid, text, int, text) from public, anon, authenticated;
grant execute on function lookup_tickets(uuid, uuid, text, int, text) to service_role;

revoke execute on function reserve_tickets_internal(jsonb, text, boolean, uuid)
  from public, anon, authenticated, service_role;
