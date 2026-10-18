-- Plan 5 · revisión final (I1, I2): límites públicos por rifa y pre-chequeo de comprobantes por IP.
-- Las funciones copiadas son copias exactas de su última versión (0026_public_limits.sql) con solo los cambios
-- indicados en su comentario; firmas, volatilidad, security definer, search_path y grants sin cambios (se
-- repiten al final).
--
-- 1. Sondeo (bitmap y giros públicos de la ruleta): cubeta propia `read:poll:<ip>:<rifa>`, 600 por minuto.
--    Antes las cuatro lecturas compartían `read:ip:<ip>` (120/min): cada espectador de la ruleta consulta cada
--    5 s (12/min) y cada lista de boletos recarga el bitmap cada 30 s, al volver a la pestaña y tras cada
--    `tickets_changed` (debounce de 1 s), así que ~10 espectadores detrás de una IP de CGNAT o Wi-Fi compartido
--    llegaban al 429 en un sorteo en vivo. 600/min por IP y rifa admite ~50 espectadores de la ruleta o
--    ~10-20 listas con ventas activas detrás de una IP; acota a una IP a 10 lecturas/s por rifa (las rifas son
--    reales: resolveRaffle valida rifa y tenant antes de la RPC, así que la cardinalidad de llaves está acotada).
-- 2. Búsqueda y azar (las que sirven para raspar la rifa) siguen en `read:ip:<ip>` 120/min por IP
--    (public_read_guard sin cambios), ahora sin el consumo del sondeo.
-- 3. proof_precheck: además de `proof:phone` (5 / 10 min), `proof:ip:<ip>` 20 / 10 min. La respuesta
--    `no_reserved_tickets` vs OK revela si un teléfono tiene apartados en la rifa; sin límite por IP una IP
--    podía barrer teléfonos (y saltarse los 30/min por IP del verificador). Se cuenta antes que el de teléfono:
--    una IP ya limitada no gasta la cubeta del teléfono ajeno.

-- Interna (como public_read_guard): solo la llaman las funciones security definer de abajo.
create or replace function public_poll_guard(p_client_ip text, p_raffle_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
begin
  if not hit_rate_limit(
    'read:poll:' || coalesce(nullif(btrim(p_client_ip), ''), 'unknown') || ':' || p_raffle_id::text,
    600, interval '1 minute') then
    raise exception using errcode = 'P0001', message = 'rate_limited';
  end if;
end;
$$;

-- Copia exacta de 0026_public_limits.sql; único cambio: public_poll_guard(ip, rifa) en vez de public_read_guard(ip).
create or replace function get_taken_bitmap_limited(p_raffle_id uuid, p_sign int, p_client_ip text)
returns text
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
begin
  perform public_poll_guard(p_client_ip, p_raffle_id);
  return get_taken_bitmap(p_raffle_id, p_sign);
end;
$$;

-- Copia exacta de 0026_public_limits.sql; único cambio: public_poll_guard(ip, rifa) en vez de public_read_guard(ip).
create or replace function public_roulette_draws_limited(p_raffle_id uuid, p_limit int, p_client_ip text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
begin
  perform public_poll_guard(p_client_ip, p_raffle_id);
  return public_roulette_draws(p_raffle_id, p_limit);
end;
$$;

-- Antes de subir a Storage. Errores (P0001): not_found | invalid_input | rate_limited | no_reserved_tickets.
-- Copia exacta de 0026_public_limits.sql; único cambio: límite `proof:ip:<ip>` (20 / 10 min) con p_client_ip
-- antes del de teléfono (y el comentario de p_client_ip).
create or replace function proof_precheck(p_tenant_id uuid, p_raffle_id uuid, p_phone text, p_client_ip text)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_phone text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
begin
  if not exists (select 1 from raffles where id = p_raffle_id and tenant_id = p_tenant_id) then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  if length(v_phone) <> 10 then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  if not hit_rate_limit('proof:ip:' || coalesce(nullif(btrim(p_client_ip), ''), 'unknown'), 20, interval '10 minutes') then
    raise exception using errcode = 'P0001', message = 'rate_limited';
  end if;
  if not hit_rate_limit('proof:phone:' || p_tenant_id || ':' || v_phone, 5, interval '10 minutes') then
    raise exception using errcode = 'P0001', message = 'rate_limited';
  end if;
  if not exists (
    select 1 from tickets t
    join contacts c on c.id = t.contact_id
    where c.tenant_id = p_tenant_id and c.phone = v_phone
      and t.raffle_id = p_raffle_id and t.status in ('reserved', 'in_review')
  ) then
    raise exception using errcode = 'P0001', message = 'no_reserved_tickets';
  end if;
end;
$$;

revoke execute on function public_poll_guard(text, uuid) from public, anon, authenticated, service_role;
revoke execute on function get_taken_bitmap_limited(uuid, int, text), public_roulette_draws_limited(uuid, int, text),
  proof_precheck(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function get_taken_bitmap_limited(uuid, int, text), public_roulette_draws_limited(uuid, int, text),
  proof_precheck(uuid, uuid, text, text) to service_role;
