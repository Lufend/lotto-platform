-- Gemelas SQL de lib/domain (priceFor, extraNumbers, pickSeller).
-- Helpers internos: solo service_role; los RPC security definer que los llaman
-- (migraciones posteriores) los ejecutan con sus propios privilegios.

create or replace function price_for(p_raffle_id uuid, p_qty int)
returns numeric
language plpgsql
stable
set search_path = public, pg_temp
as $$
declare
  v_free boolean;
  v_rem int := p_qty;
  v_total numeric := 0;
  v_one numeric;
  v_small_qty int;
  v_small_total numeric;
  r record;
  n int;
begin
  if p_qty is null or p_qty <= 0 then return 0; end if;
  select is_free into v_free from raffles where id = p_raffle_id;
  if not found or v_free then return 0; end if;

  for r in
    select qty, min(total) as total
    from raffle_price_packages
    where raffle_id = p_raffle_id and qty > 0
    group by qty
    order by qty desc
  loop
    v_small_qty := r.qty;
    v_small_total := r.total;
    if r.qty = 1 then v_one := r.total; end if;
    n := v_rem / r.qty;
    if n > 0 then
      v_total := v_total + n * r.total;
      v_rem := v_rem - n * r.qty;
    end if;
  end loop;

  if v_small_qty is null then return 0; end if;
  if v_rem > 0 then
    v_total := v_total + v_rem * coalesce(v_one, v_small_total / v_small_qty);
  end if;
  return round(v_total, 2);
end;
$$;

create or replace function extra_numbers(p_number int, p_offsets int[], p_type text, p_digits int)
returns int[]
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  v_len int := coalesce(array_length(p_offsets, 1), 0);
  v_out int[] := '{}';
  v_a bigint;
  v_last bigint;
  v_special boolean;
  v_offset bigint;
  v_num bigint := p_number;
  v_pos int;
  v_value bigint;
  v_c bigint;
  v_k numeric;
begin
  if v_len = 0 or p_type not in ('direct', 'inverse', 'mixed') then return '{}'; end if;
  v_a := p_offsets[1];
  v_last := p_offsets[v_len] + p_offsets[1];
  v_special := v_a in (33, 333, 3333, 33333, 333333, 3333333)
    and v_len = 2 and p_offsets[2] = 2 * v_a and p_digits = length(v_a::text);

  for v_pos in 1 .. v_len loop
    v_offset := p_offsets[v_pos];
    v_value := null;
    if p_type = 'direct' then
      v_value := v_offset + v_num;
    elsif p_type = 'mixed' then
      v_c := v_offset + v_num + v_pos;
      if length(v_c::text) > p_digits then
        if not v_special or (v_num <> v_a - 1 and v_num <> v_a) then
          v_k := v_pos - (v_offset::numeric / v_pos - v_num);
          -- seen[k] fuera de rango o k no entero -> NaN en TS -> se descarta
          if v_k = trunc(v_k) and v_k >= 0 and v_k < v_pos then
            v_value := p_offsets[v_k::int + 1] + v_k::int;
          end if;
        elsif v_num = v_a - 1 then
          v_value := 2 * v_a + 2;
        else
          v_value := v_a + 1;
        end if;
      elsif v_c > v_last then
        v_value := (p_offsets[1] + 1) * (v_c - v_last);
      else
        v_value := v_c;
      end if;
    else
      if v_pos % 2 = 1 then
        v_value := v_offset + (p_offsets[1] + 1) - v_num;
      else
        v_value := v_offset + v_num;
      end if;
    end if;
    if v_value is not null then v_out := v_out || v_value::int; end if;
  end loop;
  return v_out;
end;
$$;

create or replace function pick_seller(p_tenant_id uuid, p_raffle_id uuid, p_at timestamptz)
returns uuid
language plpgsql
stable
set search_path = public, pg_temp
as $$
declare
  v_ids uuid[];
  v_n int;
begin
  select array_agg(s.id order by s.sort_order, s.id) into v_ids
  from raffle_sellers rs
  join sellers s on s.id = rs.seller_id
  where rs.raffle_id = p_raffle_id and s.tenant_id = p_tenant_id;

  if v_ids is null then
    select array_agg(s.id order by s.sort_order, s.id) into v_ids
    from sellers s
    where s.tenant_id = p_tenant_id and s.in_rotation;
  end if;

  v_n := coalesce(array_length(v_ids, 1), 0);
  if v_n = 0 then return null; end if;
  return v_ids[(extract(minute from p_at at time zone 'UTC')::int % v_n) + 1];
end;
$$;

grant execute on function price_for(uuid, int), extra_numbers(int, int[], text, int),
  pick_seller(uuid, uuid, timestamptz) to service_role;
