-- Plan 5 · Task 1: límite de lectura por IP en la API pública y pre-chequeo de comprobantes.
--
-- Lectura: `read:ip:<ip>` 120 por minuto, compartido por bitmap, búsqueda, azar y giros públicos de la ruleta
-- (cada llamada cuenta 1). Se hace con envolturas `*_limited` en vez de cambiar la firma de las originales:
-- get_taken_bitmap / search_numbers / random_available / public_roulette_draws son STABLE (PostgREST las
-- correría en transacción de solo lectura y el insert de hit_rate_limit fallaría), random_available la usan
-- reserve_tickets / admin_* por dentro y public_roulette_draws la usa el render de /ruleta. Las originales no
-- cambian; las envolturas son VOLATILE, cuentan el límite y delegan. Sin IP → cubeta 'unknown' (como lookup).
--
-- Comprobantes: proof_precheck valida antes de escribir en Storage (teléfono con boletos reserved/in_review
-- en la rifa) y consume `proof:phone` (5 / 10 min). Para que una subida cuente una sola vez, attach_proof
-- (copia exacta de 0014_final_fixes.sql) deja de consumir `proof:phone`: el handler /api/proofs, su único
-- llamador, siempre ejecuta proof_precheck antes de subir el archivo y de llamar attach_proof.

-- Interna: solo la llaman las funciones security definer de abajo.
create or replace function public_read_guard(p_client_ip text)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
begin
  if not hit_rate_limit('read:ip:' || coalesce(nullif(btrim(p_client_ip), ''), 'unknown'), 120, interval '1 minute') then
    raise exception using errcode = 'P0001', message = 'rate_limited';
  end if;
end;
$$;

create or replace function get_taken_bitmap_limited(p_raffle_id uuid, p_sign int, p_client_ip text)
returns text
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
begin
  perform public_read_guard(p_client_ip);
  return get_taken_bitmap(p_raffle_id, p_sign);
end;
$$;

create or replace function search_numbers_limited(
  p_raffle_id uuid, p_mode text, p_query text, p_sign int, p_client_ip text)
returns int[]
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
begin
  perform public_read_guard(p_client_ip);
  return search_numbers(p_raffle_id, p_mode, p_query, p_sign);
end;
$$;

create or replace function random_available_limited(p_raffle_id uuid, p_count int, p_sign int, p_client_ip text)
returns int[]
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
begin
  perform public_read_guard(p_client_ip);
  return random_available(p_raffle_id, p_count, p_sign);
end;
$$;

create or replace function public_roulette_draws_limited(p_raffle_id uuid, p_limit int, p_client_ip text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
begin
  perform public_read_guard(p_client_ip);
  return public_roulette_draws(p_raffle_id, p_limit);
end;
$$;

-- Antes de subir a Storage. Errores (P0001): not_found | invalid_input | rate_limited | no_reserved_tickets.
-- p_client_ip: parte de la firma pedida; hoy no se usa (el límite pedido es por teléfono).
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

-- Copia exacta de 0014_final_fixes.sql; único cambio: sin hit_rate_limit('proof:phone:…') (lo consume proof_precheck).
create or replace function attach_proof(p_tenant_id uuid, p_raffle_id uuid, p_phone text, p_storage_path text)
returns uuid
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_phone text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_contact uuid;
  v_moved int;
  v_id uuid;
begin
  if not exists (select 1 from raffles where id = p_raffle_id and tenant_id = p_tenant_id) then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  if length(v_phone) <> 10 or nullif(btrim(coalesce(p_storage_path, '')), '') is null
     or left(p_storage_path, length(p_tenant_id::text || '/' || p_raffle_id::text || '/')) <> p_tenant_id::text || '/' || p_raffle_id::text || '/' then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  select id into v_contact from contacts where tenant_id = p_tenant_id and phone = v_phone;
  if v_contact is null then
    raise exception using errcode = 'P0001', message = 'no_reserved_tickets';
  end if;

  -- Primero se toman los candados de fila moviendo a in_review; release_expired los omitirá.
  update tickets set status = 'in_review'
  where raffle_id = p_raffle_id and contact_id = v_contact and status = 'reserved';
  get diagnostics v_moved = row_count;

  if v_moved = 0 then
    -- Reenvío con todo ya en revisión: confirmar bajo candado que siguen existiendo.
    perform 1 from tickets
    where raffle_id = p_raffle_id and contact_id = v_contact and status in ('reserved', 'in_review')
    for share;
    if not found then
      raise exception using errcode = 'P0001', message = 'no_reserved_tickets';
    end if;
  end if;

  insert into payment_proofs(tenant_id, raffle_id, contact_id, storage_path, status)
  values (p_tenant_id, p_raffle_id, v_contact, p_storage_path, 'pending')
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public_read_guard(text) from public, anon, authenticated, service_role;
revoke execute on function get_taken_bitmap_limited(uuid, int, text), search_numbers_limited(uuid, text, text, int, text),
  random_available_limited(uuid, int, int, text), public_roulette_draws_limited(uuid, int, text),
  proof_precheck(uuid, uuid, text, text), attach_proof(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function get_taken_bitmap_limited(uuid, int, text), search_numbers_limited(uuid, text, text, int, text),
  random_available_limited(uuid, int, int, text), public_roulette_draws_limited(uuid, int, text),
  proof_precheck(uuid, uuid, text, text), attach_proof(uuid, uuid, text, text) to service_role;
