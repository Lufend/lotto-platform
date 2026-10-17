-- Plan 5 · Task 5 (ronda de correcciones): tope al muestreo de random_available en rifas agotadas o casi.
-- Copia exacta de la última versión (0029_performance.sql) con solo el cambio indicado; firma, volatilidad,
-- security definer, search_path, work_mem y grants sin cambios (se repiten al final).
--
-- Antes, sin ningún libre hallado, cada ronda pedía ≈ 3.6× más candidatos (cota optimista 0.5) hasta pasar de N/5:
-- en una rifa agotada de 1 M eran ≈ 126 000 sondeos inútiles (≈ 0.44 s) antes del barrido. Ahora, si tras sondear
-- más de N/50 candidatos no apareció ninguno libre, se sale al barrido (≤ N/50 sondeos desperdiciados).

-- random_available: copia exacta de 0029_performance.sql; único cambio: la salida temprana sin hallazgos.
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
    -- Sin ningún libre tras sondear N/50 candidatos (agotada o casi): barrer ya. Con ≥ 1 % libre la
    -- probabilidad de no hallar ninguno en N/50 sondeos es ~e^(-N/5000): no cambia el caso de 99 %.
    exit when v_found = 0 and v_probes > v_total / 50;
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

revoke execute on function random_available(uuid, int, int) from public, anon, authenticated;
grant execute on function random_available(uuid, int, int) to service_role;
