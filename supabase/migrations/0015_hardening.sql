-- Endurecimiento (plan 3, tarea 1):
-- 1. Integridad entre tenants: unique (id, tenant_id) en las tablas referenciadas y FKs compuestas
--    (x_id, tenant_id) que impiden mezclar filas de tenants distintos; sustituyen a las FKs de una columna.
-- 2. Checks: miembro seller con seller_id; teléfonos de 10 dígitos (contacts, sellers, tenants.primary_phone).
-- 3. raffles_shape_guard: no se cambia la forma (is_sign, start_from, total_tickets, digits) de una rifa con boletos.
-- 4. reserve_tickets_internal: cuerpo de reserve_tickets (0011) con límites opcionales y vendedor forzado,
--    invocable solo desde otras funciones definer del dueño. reserve_tickets la envuelve sin cambiar firma ni grants.

-- 1. Integridad entre tenants -------------------------------------------------------------------
alter table raffles add constraint raffles_id_tenant_uq unique (id, tenant_id);
alter table contacts add constraint contacts_id_tenant_uq unique (id, tenant_id);
alter table sellers add constraint sellers_id_tenant_uq unique (id, tenant_id);
alter table reservations add constraint reservations_id_tenant_uq unique (id, tenant_id);

alter table tickets
  add constraint tickets_raffle_tenant_fk foreign key (raffle_id, tenant_id)
    references raffles(id, tenant_id) on delete cascade,
  add constraint tickets_contact_tenant_fk foreign key (contact_id, tenant_id)
    references contacts(id, tenant_id) on delete cascade,
  add constraint tickets_reservation_tenant_fk foreign key (reservation_id, tenant_id)
    references reservations(id, tenant_id) on delete cascade,
  add constraint tickets_seller_tenant_fk foreign key (seller_id, tenant_id)
    references sellers(id, tenant_id) on delete set null (seller_id);

alter table reservations
  add constraint reservations_raffle_tenant_fk foreign key (raffle_id, tenant_id)
    references raffles(id, tenant_id) on delete cascade,
  add constraint reservations_contact_tenant_fk foreign key (contact_id, tenant_id)
    references contacts(id, tenant_id) on delete cascade,
  add constraint reservations_seller_tenant_fk foreign key (seller_id, tenant_id)
    references sellers(id, tenant_id) on delete set null (seller_id);

alter table payment_proofs
  add constraint payment_proofs_raffle_tenant_fk foreign key (raffle_id, tenant_id)
    references raffles(id, tenant_id) on delete cascade,
  add constraint payment_proofs_contact_tenant_fk foreign key (contact_id, tenant_id)
    references contacts(id, tenant_id) on delete cascade;

alter table raffle_price_packages
  add constraint raffle_price_packages_raffle_tenant_fk foreign key (raffle_id, tenant_id)
    references raffles(id, tenant_id) on delete cascade;

alter table raffle_sellers
  add constraint raffle_sellers_raffle_tenant_fk foreign key (raffle_id, tenant_id)
    references raffles(id, tenant_id) on delete cascade,
  add constraint raffle_sellers_seller_tenant_fk foreign key (seller_id, tenant_id)
    references sellers(id, tenant_id) on delete cascade;

-- Las FKs de una columna equivalentes se eliminan: la compuesta ya exige que el padre exista y, si
-- convivieran ambas, PostgREST no podría embeber (p. ej. raffle_sellers → sellers) por relación ambigua.
alter table tickets
  drop constraint tickets_raffle_id_fkey,
  drop constraint tickets_contact_id_fkey,
  drop constraint tickets_reservation_id_fkey,
  drop constraint tickets_seller_id_fkey;
alter table reservations
  drop constraint reservations_raffle_id_fkey,
  drop constraint reservations_contact_id_fkey,
  drop constraint reservations_seller_id_fkey;
alter table payment_proofs
  drop constraint payment_proofs_raffle_id_fkey,
  drop constraint payment_proofs_contact_id_fkey;
alter table raffle_price_packages drop constraint raffle_price_packages_raffle_id_fkey;
alter table raffle_sellers
  drop constraint raffle_sellers_raffle_id_fkey,
  drop constraint raffle_sellers_seller_id_fkey;

-- 2. Checks --------------------------------------------------------------------------------------
alter table members add constraint members_seller_has_seller_id check (role <> 'seller' or seller_id is not null);
alter table contacts add constraint contacts_phone_10_digits check (phone ~ '^[0-9]{10}$');
alter table sellers add constraint sellers_phone_10_digits check (phone ~ '^[0-9]{10}$');
alter table tenants add constraint tenants_primary_phone_10_digits
  check (primary_phone is null or primary_phone ~ '^[0-9]{10}$');

-- 3. Forma de la rifa congelada si ya tiene boletos ----------------------------------------------
-- security definer: la existencia de boletos no debe depender de la RLS de quien actualiza.
create or replace function raffles_shape_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from tickets where raffle_id = old.id) then
    raise exception using errcode = 'P0001', message = 'raffle_has_tickets';
  end if;
  return new;
end;
$$;

revoke execute on function raffles_shape_guard() from public, anon, authenticated, service_role;

-- Solo UPDATE (no INSERT) y solo si algún valor de forma cambia de verdad.
create trigger raffles_shape_guard
  before update of is_sign, start_from, total_tickets, digits on raffles
  for each row
  when (old.is_sign is distinct from new.is_sign
        or old.start_from is distinct from new.start_from
        or old.total_tickets is distinct from new.total_tickets
        or old.digits is distinct from new.digits)
  execute function raffles_shape_guard();

-- 4. Reserva interna -----------------------------------------------------------------------------
-- p_apply_limits = false omite los dos hit_rate_limit; p_seller_id no nulo (del tenant de la rifa)
-- reemplaza a pick_seller. Sin EXECUTE para public/anon/authenticated/service_role: solo la invocan
-- otras funciones security definer del mismo dueño (reserve_tickets y futuras RPC admin_*).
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
  where r.id = v_raffle_id;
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
  if (v_r.settings->'replace_taken_numbers') is distinct from 'false'::jsonb then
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

revoke execute on function reserve_tickets_internal(jsonb, text, boolean, uuid)
  from public, anon, authenticated, service_role;

-- Misma firma, mismos grants y mismo comportamiento que 0011.
create or replace function reserve_tickets(p_payload jsonb, p_client_ip text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
begin
  return reserve_tickets_internal(p_payload, p_client_ip, true);
end;
$$;

revoke execute on function reserve_tickets(jsonb, text) from public, anon, authenticated;
grant execute on function reserve_tickets(jsonb, text) to service_role;
