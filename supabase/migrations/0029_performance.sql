-- Plan 5 · Task 5: rendimiento con rifas de un millón y exportaciones grandes.
-- Las funciones copiadas son copias exactas de su última versión con solo los cambios indicados en su
-- comentario; firmas, volatilidad, security definer, search_path y grants sin cambios (se repiten al final).
--
-- 1. random_available (última versión: 0014_final_fixes.sql): sin el count(*) previo de ocupados y con
--    muestreo adaptativo (el tamaño de cada ronda sale de la fracción libre observada). Entre 70 y 90 %
--    vendido ya no cae al barrido de toda la rifa. El barrido final queda igual. random_available_limited
--    (0026) y reserve_tickets la llaman por nombre: no cambian.
-- 2. admin_export_tickets (última versión: 0021_final_fixes.sql): la condición de llave ya no es
--    `p_after_number is null or (...)`: con el plan genérico de plpgsql esa OR impedía usar el índice
--    (raffle_id, number, sign) como condición y cada página releía la rifa desde el principio (O(N²) al
--    exportar). Ahora es `(number, sign) > (coalesce(p_after_number, -1), coalesce(p_after_sign, -1))`
--    (number ≥ 0 y sign ≥ 0 por check: -1 equivale a "desde el inicio"). Además acepta en p_filters la clave
--    opcional `before_number` (entero, cota superior exclusiva, también condición de índice): la ruta de
--    exportación recorre tramos de números en paralelo y los emite en orden.
-- 3. admin_raffle_sold_counts (nueva): boletos pagados por rifa del cliente en una sola llamada (la lista de
--    rifas del panel hacía un conteo por rifa). Lectura: admin/superadmin del cliente, sin chequeo de
--    suspensión (como las demás lecturas del panel).

-- 1. random_available ----------------------------------------------------------------------------

-- random_available: copia exacta de 0014_final_fixes.sql; único cambio: el muestreo (sin count(*) previo,
-- rondas adaptativas, hasta 8, y salida al barrido cuando muestrear costaría más).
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
  v_have int := 0;
  v_cand int := v_want * 2 + 10;
  v_probes bigint := 0;
  v_found bigint := 0;
begin
  select start_from, total_tickets into v_start, v_total from raffles where id = p_raffle_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  if v_want = 0 then return '{}'; end if;

  -- Muestreo adaptativo, sin contar antes los ocupados (contar ~N filas costaba más que muestrear).
  -- Ronda 1: 2×faltan+10 candidatos. Siguientes: la fracción libre se estima con lo observado
  -- (libres hallados / candidatos probados; sin hallazgos se usa 0.5 como cota optimista) y se piden
  -- faltan / fracción × 1.3 + 10 (tope: el tamaño de la rifa). Si eso pasa de un quinto de la rifa,
  -- sondear cuesta más que barrer (medido en staging): se sale al barrido.
  while v_have < v_want and v_round < 8 loop
    v_round := v_round + 1;
    select coalesce(array_agg(c.n), '{}') into v_res
    from (
      select distinct c0.n
      from (
        select v_start + floor(random() * v_total)::int as n
        from generate_series(1, v_cand)
        union
        select unnest(v_res)
      ) c0
      where not exists (select 1 from tickets t
                        where t.raffle_id = p_raffle_id and t.sign = p_sign and t.number = c0.n)
    ) c;
    v_probes := v_probes + v_cand;
    v_found := v_found + coalesce(array_length(v_res, 1), 0) - v_have;
    v_have := coalesce(array_length(v_res, 1), 0);
    exit when v_have >= v_want;
    v_cand := least(ceil((v_want - v_have) * v_probes * 1.3 / greatest(v_found, 0.5)), v_total)::int + 10;
    exit when v_cand > v_total / 5;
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

-- 2. admin_export_tickets ------------------------------------------------------------------------

-- admin_export_tickets: copia exacta de 0021_final_fixes.sql; cambios: la condición de llave sin OR y el filtro
-- opcional before_number (no entero → invalid_input, como seller_id).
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
  v_before int;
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
    v_before := nullif(v_f->>'before_number', '')::int;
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
      and (t.number, t.sign) > (coalesce(p_after_number, -1), coalesce(p_after_sign, -1))
      and t.number < coalesce(v_before, 2147483647)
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

-- 3. admin_raffle_sold_counts --------------------------------------------------------------------

-- Boletos pagados por rifa del cliente (todas sus rifas; sin boletos pagados → 0).
create or replace function admin_raffle_sold_counts(p_tenant_id uuid)
returns table (raffle_id uuid, sold bigint)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if p_tenant_id is null then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  if coalesce(auth_role(p_tenant_id), '') not in ('admin', 'superadmin') then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
  return query
    select r.id, count(t.number)
    from raffles r
    left join tickets t on t.raffle_id = r.id and t.status = 'paid'
    where r.tenant_id = p_tenant_id
    group by r.id;
end;
$$;

-- Privilegios ------------------------------------------------------------------------------------
revoke execute on function random_available(uuid, int, int) from public, anon, authenticated;
grant execute on function random_available(uuid, int, int) to service_role;

revoke execute on function admin_export_tickets(uuid, jsonb, int, int, int), admin_raffle_sold_counts(uuid)
  from public, anon;
grant execute on function admin_export_tickets(uuid, jsonb, int, int, int), admin_raffle_sold_counts(uuid)
  to authenticated;
