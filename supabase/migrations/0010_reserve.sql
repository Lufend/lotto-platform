-- Apartado atómico, búsqueda de contacto y límites de uso (spec §4.4, §4.5, §7.4).
-- Exclusividad: solo la PK de tickets + insert ... on conflict do nothing (sin locks de tabla).
-- Idempotencia: unique(reservations.idempotency_key); el resultado se guarda en reservations.result.
-- Errores: raise P0001 con message = closed | blocked | invalid_input | rate_limited | not_found.

-- Ventana fija: true = permitido. Interno (solo service_role / funciones security definer).
create or replace function hit_rate_limit(p_key text, p_max int, p_window interval)
returns boolean
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_count int;
begin
  insert into rate_limits(key, window_start, count)
  values (p_key, date_bin(p_window, now(), timestamptz 'epoch'), 1)
  on conflict (key, window_start) do update set count = rate_limits.count + 1
  returning count into v_count;
  return v_count <= p_max;
end;
$$;

create or replace function lookup_contact(p_tenant_id uuid, p_phone text, p_client_ip text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_ip text := coalesce(nullif(btrim(p_client_ip), ''), 'unknown');
  v_phone text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_c contacts%rowtype;
  v_unpaid jsonb;
begin
  if not hit_rate_limit('lookup:ip:' || v_ip, 30, interval '1 minute') then
    raise exception using errcode = 'P0001', message = 'rate_limited';
  end if;
  if p_tenant_id is null or length(v_phone) <> 10 then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  select * into v_c from contacts where tenant_id = p_tenant_id and phone = v_phone;
  if not found then
    return jsonb_build_object('exists', false, 'name', null, 'last_name', null, 'state', null,
                              'blocked', false, 'unpaid', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('raffle_code', r.code, 'number', t.number, 'sign', t.sign)
                            order by r.code, t.sign, t.number), '[]')
  into v_unpaid
  from tickets t join raffles r on r.id = t.raffle_id
  where t.tenant_id = p_tenant_id and t.contact_id = v_c.id and t.status = 'reserved' and r.is_active;

  return jsonb_build_object('exists', true, 'name', v_c.name, 'last_name', v_c.last_name,
                            'state', v_c.state, 'blocked', v_c.blocked, 'unpaid', v_unpaid);
end;
$$;

create or replace function reserve_tickets(p_payload jsonb, p_client_ip text)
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
  if v_key is null or v_raffle_id is null then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  -- 1. Idempotencia: misma llave → mismo resultado guardado.
  select result into v_result from reservations where idempotency_key = v_key;
  if found then return v_result; end if;

  -- 2a. Límite por IP.
  if not hit_rate_limit('reserve:ip:' || v_ip, 10, interval '1 minute') then
    raise exception using errcode = 'P0001', message = 'rate_limited';
  end if;

  -- 2b. Rifa (y tenant) existentes.
  select r.id, r.tenant_id, r.total_tickets, r.digits, r.start_from, r.draw_date, r.date_mode,
         r.is_active, r.is_ready_for_sale, r.opportunity_type, r.opportunity_offsets, r.is_sign,
         r.reservation_minutes, r.max_per_reservation, r.currency,
         t.status as tenant_status, t.settings, t.allowed_states, t.primary_phone
  into v_r
  from raffles r join tenants t on t.id = r.tenant_id
  where r.id = v_raffle_id;
  if not found or (v_tenant_check is not null and v_tenant_check <> v_r.tenant_id) then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;

  -- 2c. Teléfono (10 dígitos) y límite por teléfono.
  v_phone := regexp_replace(coalesce(p_payload->>'phone', ''), '\D', '', 'g');
  if length(v_phone) <> 10 then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  if not hit_rate_limit('reserve:phone:' || v_r.tenant_id || ':' || v_phone, 5, interval '1 minute') then
    raise exception using errcode = 'P0001', message = 'rate_limited';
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

  -- 4. Vendedor por rotación; si no hay, teléfono principal del tenant.
  v_seller_id := pick_seller(v_r.tenant_id, v_raffle_id, now());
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
    select result into v_result from reservations where idempotency_key = v_key;
    if found then return v_result; end if;
    raise;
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

revoke execute on function hit_rate_limit(text, int, interval), lookup_contact(uuid, text, text),
  reserve_tickets(jsonb, text) from public, anon, authenticated;
grant execute on function hit_rate_limit(text, int, interval), lookup_contact(uuid, text, text),
  reserve_tickets(jsonb, text) to service_role;
