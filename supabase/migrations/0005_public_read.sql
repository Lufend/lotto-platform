-- Lectura pública de boletos: bitmap de ocupados, búsqueda y selección al azar.
-- Solo service_role puede ejecutarlas.

create or replace function get_taken_bitmap(p_raffle_id uuid, p_sign int default 0)
returns text
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_start int;
  v_total int;
  v_hex text;
begin
  select start_from, total_tickets into v_start, v_total from raffles where id = p_raffle_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;

  -- LSB primero: i = n - start_from, byte i>>3, bit i&7
  select string_agg(lpad(to_hex(coalesce(b.v, 0)), 2, '0'), '' order by g.i)
    into v_hex
  from generate_series(0, (v_total + 7) / 8 - 1) as g(i)
  left join (
    select ((t.number - v_start) >> 3) as byte_i,
           sum(1 << ((t.number - v_start) & 7))::int as v
    from tickets t
    where t.raffle_id = p_raffle_id and t.sign = p_sign
      and t.number >= v_start and t.number < v_start + v_total
    group by 1
  ) b on b.byte_i = g.i;

  return replace(encode(decode(v_hex, 'hex'), 'base64'), E'\n', '');
end;
$$;

create or replace function search_numbers(
  p_raffle_id uuid, p_mode text, p_query text, p_sign int default 0, p_limit int default 200)
returns int[]
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_start int;
  v_total int;
  v_digits int;
  v_n int;
  v_res int[];
begin
  select start_from, total_tickets, digits into v_start, v_total, v_digits
  from raffles where id = p_raffle_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;

  if p_mode not in ('exact', 'contains') or p_query is null or p_query !~ '^[0-9]+$' then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  if p_mode = 'exact' then
    if length(p_query) > 9 then return '{}'; end if;
    v_n := p_query::int;
    if v_n < v_start or v_n >= v_start + v_total then return '{}'; end if;
    if exists (select 1 from tickets where raffle_id = p_raffle_id and sign = p_sign and number = v_n) then
      return '{}';
    end if;
    return array[v_n];
  end if;

  select coalesce(array_agg(n order by n), '{}') into v_res
  from (
    select g.n
    from generate_series(v_start, v_start + v_total - 1) as g(n)
    where lpad(g.n::text, v_digits, '0') like '%' || p_query || '%'
      and not exists (select 1 from tickets t
                      where t.raffle_id = p_raffle_id and t.sign = p_sign and t.number = g.n)
    order by g.n
    limit greatest(least(coalesce(p_limit, 200), 200), 0)
  ) s;
  return v_res;
end;
$$;

create or replace function random_available(p_raffle_id uuid, p_count int, p_sign int default 0)
returns int[]
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_start int;
  v_total int;
  v_want int := least(greatest(coalesce(p_count, 0), 0), 1000);
  v_res int[] := '{}';
  v_round int := 0;
begin
  select start_from, total_tickets into v_start, v_total from raffles where id = p_raffle_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  if v_want = 0 then return '{}'; end if;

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
  select coalesce(array_agg(x), '{}') into v_res
  from (
    select g.n as x
    from generate_series(v_start, v_start + v_total - 1) as g(n)
    where not exists (select 1 from tickets t
                      where t.raffle_id = p_raffle_id and t.sign = p_sign and t.number = g.n)
    order by random()
    limit v_want
  ) q;
  return v_res;
end;
$$;

grant execute on function get_taken_bitmap(uuid, int), search_numbers(uuid, text, text, int, int),
  random_available(uuid, int, int) to service_role;
