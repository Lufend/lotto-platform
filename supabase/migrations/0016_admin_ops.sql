-- Operación del panel (plan 3, tarea 2): boletos, comprobantes, indicadores y listas.
--
-- Todas las admin_* son security definer (authenticated no tiene escrituras), derivan el tenant de la
-- fila afectada (rifa o comprobante) y exigen rol con auth_role/auth_seller_id:
--   * sin rol → P0001 'forbidden';
--   * vendedor: cada boleto/reserva afectado debe tener seller_id = auth_seller_id(tenant); si alguno no,
--     'forbidden' sin efecto parcial (los boletos se bloquean antes de comprobar).
-- p_items = [{ "number": int ≥ 0, "sign": int 0–12 }], 1–1000 elementos, sin repetidos; los que no existen
-- se ignoran (no cuentan). Cada escritura deja una fila en audit_log (sin teléfonos ni nombres).
-- Helpers internos (parse_ticket_items, panel_raffle_access, panel_lock_items, notify_tickets_changed):
-- sin EXECUTE para nadie; solo los invocan las funciones definer del mismo dueño.

-- Helpers -----------------------------------------------------------------------------------------

create or replace function parse_ticket_items(p_items jsonb, out o_signs smallint[], out o_numbers int[])
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  v_bad boolean;
  v_distinct int;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 1000 then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  select bool_or(case
           when jsonb_typeof(e) <> 'object' then true
           when jsonb_typeof(e->'number') is distinct from 'number'
                or jsonb_typeof(e->'sign') is distinct from 'number' then true
           else (e->>'number')::numeric <> trunc((e->>'number')::numeric)
                or (e->>'number')::numeric < 0 or (e->>'number')::numeric > 2147483647
                or (e->>'sign')::numeric not in (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12) end)
  into v_bad
  from jsonb_array_elements(p_items) e;
  if v_bad then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  select array_agg((e->>'sign')::numeric::smallint order by i), array_agg((e->>'number')::numeric::int order by i)
  into o_signs, o_numbers
  from jsonb_array_elements(p_items) with ordinality x(e, i);
  select count(*) into v_distinct from (select distinct s, n from unnest(o_signs, o_numbers) u(s, n)) d;
  if v_distinct <> cardinality(o_numbers) then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
end;
$$;

-- Tenant de la rifa + rol del usuario. Rifa inexistente → not_found; sin rol (o vendedor donde no se
-- permite) → forbidden. o_seller solo para el rol seller.
create or replace function panel_raffle_access(p_raffle_id uuid, p_allow_seller boolean,
                                               out o_tenant uuid, out o_role text, out o_seller uuid)
language plpgsql
stable
set search_path = public, pg_temp
as $$
begin
  select tenant_id into o_tenant from raffles where id = p_raffle_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  o_role := auth_role(o_tenant);
  if o_role is null or (o_role = 'seller' and not p_allow_seller) then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
  if o_role = 'seller' then
    o_seller := auth_seller_id(o_tenant);
    if o_seller is null then
      raise exception using errcode = 'P0001', message = 'forbidden';
    end if;
  end if;
end;
$$;

-- Bloquea los boletos pedidos (orden fijo) y, si p_seller no es nulo, exige que todos sean suyos.
create or replace function panel_lock_items(p_raffle_id uuid, p_signs smallint[], p_numbers int[], p_seller uuid)
returns void
language plpgsql
volatile
set search_path = public, pg_temp
as $$
begin
  perform 1
  from tickets t join unnest(p_signs, p_numbers) i(s, n) on t.sign = i.s and t.number = i.n
  where t.raffle_id = p_raffle_id
  order by t.sign, t.number
  for update of t;
  if p_seller is not null and exists (
    select 1 from tickets t join unnest(p_signs, p_numbers) i(s, n) on t.sign = i.s and t.number = i.n
    where t.raffle_id = p_raffle_id and t.seller_id is distinct from p_seller) then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
end;
$$;

-- Broadcast Realtime por signo (mismo formato que reserve/release_expired); un fallo nunca aborta.
create or replace function notify_tickets_changed(p_raffle_id uuid, p_signs smallint[], p_numbers int[])
returns void
language plpgsql
volatile
set search_path = public, pg_temp
as $$
declare
  v_grp record;
begin
  for v_grp in
    select s, array_agg(n order by n) as nums
    from unnest(coalesce(p_signs, '{}'), coalesce(p_numbers, '{}')) u(s, n)
    group by s
  loop
    begin
      perform realtime.send(jsonb_build_object('numbers', to_jsonb(v_grp.nums), 'sign', v_grp.s),
                            'tickets_changed', 'raffle:' || p_raffle_id, false);
    exception when others then
      null;
    end;
  end loop;
end;
$$;

revoke execute on function parse_ticket_items(jsonb), panel_raffle_access(uuid, boolean),
  panel_lock_items(uuid, smallint[], int[], uuid), notify_tickets_changed(uuid, smallint[], int[])
  from public, anon, authenticated, service_role;

-- Boletos ----------------------------------------------------------------------------------------

-- reserved/in_review → paid. Los ya pagados no cambian ni cuentan.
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
begin
  select * into v_ctx from panel_raffle_access(p_raffle_id, true);
  select * into v_signs, v_numbers from parse_ticket_items(p_items);
  perform panel_lock_items(p_raffle_id, v_signs, v_numbers, v_ctx.o_seller);

  with upd as (
    update tickets t set status = 'paid', paid_at = now()
    from unnest(v_signs, v_numbers) i(s, n)
    where t.raffle_id = p_raffle_id and t.sign = i.s and t.number = i.n and t.status in ('reserved', 'in_review')
    returning t.sign, t.number
  )
  select count(*), array_agg(sign), array_agg(number),
         coalesce(jsonb_agg(jsonb_build_object('number', number, 'sign', sign)), '[]')
  into v_count, v_ch_s, v_ch_n, v_items
  from upd;

  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_ctx.o_tenant, auth.uid(), 'mark_paid', 'raffle', p_raffle_id::text,
          jsonb_build_object('count', v_count, 'items', v_items));
  perform notify_tickets_changed(p_raffle_id, v_ch_s, v_ch_n);
  return v_count;
end;
$$;

-- Solo admin. reserved/in_review → released_tickets; un boleto pagado en la lista → 'ticket_paid' (nada se libera).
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
    returning sign, number
  )
  select count(*), array_agg(sign), array_agg(number),
         coalesce(jsonb_agg(jsonb_build_object('number', number, 'sign', sign)), '[]')
  into v_count, v_ch_s, v_ch_n, v_items
  from ins;

  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_ctx.o_tenant, auth.uid(), 'release', 'raffle', p_raffle_id::text,
          jsonb_build_object('count', v_count, 'items', v_items, 'reason', v_reason));
  perform notify_tickets_changed(p_raffle_id, v_ch_s, v_ch_n);
  return v_count;
end;
$$;

-- Solo admin. Upsert del contacto (tenant de la rifa) y cambio de contact_id de los boletos (cualquier estado).
-- La reserva original conserva su contact_id (folio/total siguen siendo los de la venta original).
create or replace function admin_reassign(p_raffle_id uuid, p_items jsonb, p_phone text, p_name text,
                                          p_last_name text, p_state text)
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
  v_phone text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_name text := nullif(btrim(coalesce(p_name, '')), '');
  v_last_name text := nullif(btrim(coalesce(p_last_name, '')), '');
  v_state text := nullif(upper(btrim(coalesce(p_state, ''))), '');
  v_contact uuid;
  v_blocked boolean;
  v_count int;
  v_items jsonb;
begin
  select * into v_ctx from panel_raffle_access(p_raffle_id, false);
  if length(v_phone) <> 10 or v_name is null or length(v_name) > 100
     or length(coalesce(v_last_name, '')) > 100 or length(coalesce(v_state, '')) > 100 then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  select * into v_signs, v_numbers from parse_ticket_items(p_items);
  perform panel_lock_items(p_raffle_id, v_signs, v_numbers, null);

  insert into contacts(tenant_id, phone, name, last_name, state)
  values (v_ctx.o_tenant, v_phone, v_name, v_last_name, v_state)
  on conflict (tenant_id, phone) do update
    set name = excluded.name, last_name = excluded.last_name, state = excluded.state
  returning id, blocked into v_contact, v_blocked;
  if v_blocked then
    raise exception using errcode = 'P0001', message = 'blocked';
  end if;

  with upd as (
    update tickets t set contact_id = v_contact
    from unnest(v_signs, v_numbers) i(s, n)
    where t.raffle_id = p_raffle_id and t.sign = i.s and t.number = i.n
    returning t.sign, t.number
  )
  select count(*), coalesce(jsonb_agg(jsonb_build_object('number', number, 'sign', sign)), '[]')
  into v_count, v_items
  from upd;

  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_ctx.o_tenant, auth.uid(), 'reassign', 'raffle', p_raffle_id::text,
          jsonb_build_object('count', v_count, 'items', v_items, 'contact_id', v_contact));
  return v_count;
end;
$$;

-- Admin o vendedor (sus boletos). null/'' (o solo espacios) borra; ≤ 500 caracteres.
create or replace function admin_comment(p_raffle_id uuid, p_items jsonb, p_comment text)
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
  v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
  v_count int;
  v_items jsonb;
begin
  select * into v_ctx from panel_raffle_access(p_raffle_id, true);
  if length(coalesce(v_comment, '')) > 500 then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  select * into v_signs, v_numbers from parse_ticket_items(p_items);
  perform panel_lock_items(p_raffle_id, v_signs, v_numbers, v_ctx.o_seller);

  with upd as (
    update tickets t set admin_comment = v_comment
    from unnest(v_signs, v_numbers) i(s, n)
    where t.raffle_id = p_raffle_id and t.sign = i.s and t.number = i.n
    returning t.sign, t.number
  )
  select count(*), coalesce(jsonb_agg(jsonb_build_object('number', number, 'sign', sign)), '[]')
  into v_count, v_items
  from upd;

  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_ctx.o_tenant, auth.uid(), 'comment', 'raffle', p_raffle_id::text,
          jsonb_build_object('count', v_count, 'items', v_items, 'cleared', v_comment is null));
  return v_count;
end;
$$;

-- Admin o vendedor. Tenant = el de la rifa del payload (tenant_id del payload, si viene, debe coincidir).
-- Sin límites de uso; vendedor → la reserva queda a su nombre; admin → rotación normal.
-- El broadcast lo emite reserve_tickets_internal.
create or replace function admin_manual_reserve(p_payload jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_raffle uuid;
  v_payload_tenant uuid;
  v_ctx record;
  v_res jsonb;
begin
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  begin
    v_raffle := (p_payload->>'raffle_id')::uuid;
    v_payload_tenant := (p_payload->>'tenant_id')::uuid;
  exception when others then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end;
  if v_raffle is null then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  select * into v_ctx from panel_raffle_access(v_raffle, true);
  if v_payload_tenant is not null and v_payload_tenant <> v_ctx.o_tenant then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;

  v_res := reserve_tickets_internal(p_payload || jsonb_build_object('tenant_id', v_ctx.o_tenant),
                                    null, false, v_ctx.o_seller);

  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_ctx.o_tenant, auth.uid(), 'manual_reserve', 'raffle', v_raffle::text,
          jsonb_build_object('reservation_id', v_res->'reservation_id',
                             'ok', jsonb_array_length(coalesce(v_res->'ok', '[]')),
                             'replaced', jsonb_array_length(coalesce(v_res->'replaced', '[]')),
                             'rejected', jsonb_array_length(coalesce(v_res->'rejected', '[]'))));
  return v_res;
end;
$$;

-- Comprobantes -----------------------------------------------------------------------------------

-- Admin, o vendedor si el contacto tiene reservas suyas en la rifa y todos los boletos afectados son suyos.
-- Aprobar: boletos in_review del contacto en la rifa (o solo p_items) → paid; proof approved.
-- Rechazar (p_reason obligatorio, ≤ 200; p_items no aplica): proof rejected; boletos in_review → reserved y
-- sus reservas vencen en now() + reservation_minutes (null si la rifa no vence).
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
  v_minutes int;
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
    select reservation_minutes into v_minutes from raffles where id = v_p.raffle_id;
    update tickets t set status = 'reserved'
    from unnest(coalesce(v_aff_s, '{}'), coalesce(v_aff_n, '{}')) i(s, n)
    where t.raffle_id = v_p.raffle_id and t.sign = i.s and t.number = i.n;
    get diagnostics v_returned = row_count;
    update reservations r
    set expires_at = case when v_minutes is not null then now() + make_interval(mins => v_minutes) end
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

-- Lecturas ---------------------------------------------------------------------------------------

-- Indicadores de la rifa. Vendedor: los conteos, montos, comprobantes, by_seller y by_source se limitan a
-- sus boletos; total y free son de toda la rifa (los ocupados ya son públicos en el mapa).
-- total = total_tickets, o total_tickets * 12 si la rifa es por signo (cada número existe en 12 signos).
-- Montos por reservación: confirmed = Σ price_for(rifa, pagados), pending = Σ price_for(rifa, no pagados).
-- by_seller.reserved = boletos no pagados (reserved + in_review).
create or replace function admin_dashboard(p_raffle_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_ctx record;
  v_total int;
  v_taken int;
  v_out jsonb;
begin
  select * into v_ctx from panel_raffle_access(p_raffle_id, true);
  select total_tickets * case when is_sign then 12 else 1 end into v_total from raffles where id = p_raffle_id;
  select count(*) into v_taken from tickets where raffle_id = p_raffle_id;

  with tk as (
    select t.status, t.seller_id, t.reservation_id, r.source
    from tickets t join reservations r on r.id = t.reservation_id
    where t.raffle_id = p_raffle_id and (v_ctx.o_seller is null or t.seller_id = v_ctx.o_seller)
  ), per_res as (
    select count(*) filter (where status = 'paid')::int as paid_n,
           count(*) filter (where status <> 'paid')::int as unpaid_n
    from tk group by reservation_id
  )
  select jsonb_build_object(
    'total', v_total,
    'paid', (select count(*) from tk where status = 'paid'),
    'in_review', (select count(*) from tk where status = 'in_review'),
    'reserved', (select count(*) from tk where status = 'reserved'),
    'free', v_total - v_taken,
    'confirmed_amount', (select coalesce(sum(price_for(p_raffle_id, paid_n)), 0) from per_res),
    'pending_amount', (select coalesce(sum(price_for(p_raffle_id, unpaid_n)), 0) from per_res),
    'pending_proofs', (select count(*) from payment_proofs pp
                       where pp.raffle_id = p_raffle_id and pp.status = 'pending'
                         and (v_ctx.o_seller is null or exists (
                           select 1 from reservations r
                           where r.contact_id = pp.contact_id and r.raffle_id = pp.raffle_id
                             and r.seller_id = v_ctx.o_seller))),
    'by_seller', (select coalesce(jsonb_agg(jsonb_build_object('seller_id', g.seller_id, 'name', g.name,
                                                                'reserved', g.reserved, 'paid', g.paid)
                                            order by g.name nulls last), '[]')
                  from (select tk.seller_id, s.name,
                               count(*) filter (where tk.status <> 'paid') as reserved,
                               count(*) filter (where tk.status = 'paid') as paid
                        from tk left join sellers s on s.id = tk.seller_id
                        group by tk.seller_id, s.name) g),
    'by_source', (select coalesce(jsonb_agg(jsonb_build_object('source', g.source, 'count', g.c)
                                            order by g.source nulls last), '[]')
                  from (select source, count(*) as c from tk group by source) g))
  into v_out;
  return v_out;
end;
$$;

-- Boletos de la rifa (vendedor: solo los suyos). Filtros: status, seller_id, source y q
-- (10 dígitos = teléfono; solo dígitos = número exacto; otro texto = nombre/apellido ilike).
-- p_offset ≥ 0 (null = 0); p_limit 1–200 (null = 50). Orden number, sign.
create or replace function admin_list_tickets(p_raffle_id uuid, p_filters jsonb, p_offset int, p_limit int)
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
  v_offset int := coalesce(p_offset, 0);
  v_limit int := coalesce(p_limit, 50);
  v_out jsonb;
begin
  select * into v_ctx from panel_raffle_access(p_raffle_id, true);
  if jsonb_typeof(v_f) <> 'object' or v_offset < 0 or v_limit < 1 or v_limit > 200 then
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

  with f as (
    select t.number, t.sign, t.status, c.name, c.last_name, c.phone, c.state, t.seller_id, s.name as seller_name,
           r.source, r.folio, t.created_at as reserved_at, t.paid_at, t.admin_comment, t.extra_numbers,
           t.reservation_id, t.contact_id
    from tickets t
    join contacts c on c.id = t.contact_id
    join reservations r on r.id = t.reservation_id
    left join sellers s on s.id = t.seller_id
    where t.raffle_id = p_raffle_id
      and (v_ctx.o_seller is null or t.seller_id = v_ctx.o_seller)
      and (v_status is null or t.status = v_status)
      and (v_seller is null or t.seller_id = v_seller)
      and (v_source is null or r.source = v_source)
      and (v_phone is null or c.phone = v_phone)
      and (v_number is null or t.number = v_number)
      and (v_pat is null or c.name ilike v_pat or c.last_name ilike v_pat
           or (coalesce(c.name, '') || ' ' || coalesce(c.last_name, '')) ilike v_pat)
  )
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(to_jsonb(p) order by p.number, p.sign)
                       from (select * from f order by number, sign offset v_offset limit v_limit) p), '[]'),
    'total', (select count(*) from f))
  into v_out;
  return v_out;
end;
$$;

-- Comprobantes del tenant (verificado con auth_role; vendedor: solo los de contactos con reservas suyas en
-- esa rifa, y solo sus boletos). expected_total = price_for(rifa, boletos in_review del contacto).
-- Orden: más recientes primero.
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
  if (v_status is not null and v_status not in ('pending', 'approved', 'rejected'))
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
               'expected_total', price_for(p.raffle_id, (
                 select count(*)::int from tickets t
                 where t.raffle_id = p.raffle_id and t.contact_id = p.contact_id and t.status = 'in_review'
                   and (v_seller is null or t.seller_id = v_seller))))
             order by p.created_at desc, p.id)
      from page p), '[]'),
    'total', (select count(*) from f))
  into v_out;
  return v_out;
end;
$$;

-- Privilegios ------------------------------------------------------------------------------------
revoke execute on function
  admin_mark_paid(uuid, jsonb), admin_release(uuid, jsonb, text),
  admin_reassign(uuid, jsonb, text, text, text, text), admin_comment(uuid, jsonb, text),
  admin_manual_reserve(jsonb), admin_review_proof(uuid, boolean, text, jsonb),
  admin_dashboard(uuid), admin_list_tickets(uuid, jsonb, int, int), admin_list_proofs(uuid, text, int, int)
  from public, anon;
grant execute on function
  admin_mark_paid(uuid, jsonb), admin_release(uuid, jsonb, text),
  admin_reassign(uuid, jsonb, text, text, text, text), admin_comment(uuid, jsonb, text),
  admin_manual_reserve(jsonb), admin_review_proof(uuid, boolean, text, jsonb),
  admin_dashboard(uuid), admin_list_tickets(uuid, jsonb, int, int), admin_list_proofs(uuid, text, int, int)
  to authenticated;
