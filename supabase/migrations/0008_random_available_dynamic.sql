-- random_available: el barrido de respaldo usa SQL dinámico (plan personalizado) y work_mem mayor.
create or replace function random_available(p_raffle_id uuid, p_count int, p_sign int default 0)
returns int[]
language plpgsql stable security definer set search_path = public, pg_temp set work_mem = '64MB'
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

  -- Si más de la mitad está ocupada, el muestreo rinde poco: ir directo al barrido.
  select count(*) into v_taken from tickets
  where raffle_id = p_raffle_id and sign = p_sign
    and number >= v_start and number < v_start + v_total;
  if v_taken * 2 > v_total then v_round := 5; end if;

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

grant execute on function random_available(uuid, int, int) to service_role;
