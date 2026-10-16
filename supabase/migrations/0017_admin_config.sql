-- Configuración del panel (plan 3, tarea 3): rifas y paquetes, tenant, vendedores, cuentas de pago,
-- portadas, orden y contactos.
--
-- Todas las admin_* son security definer, solo admin/superadmin (vendedor o sin rol → P0001 'forbidden').
-- El tenant sale de la fila afectada o de p_tenant_id verificado con auth_role; una fila de otro tenant
-- → 'forbidden'; fila inexistente → 'not_found'. Errores de validación → P0001 'invalid_input' con el
-- campo culpable en DETAIL (p. ej. 'brand_color', 'code', 'packages', 'seller_has_user') para que el panel
-- lo resalte; el cliente nunca muestra el texto crudo. Claves desconocidas en los jsonb → invalid_input con
-- la clave en DETAIL. Cada escritura deja una fila en audit_log (solo nombres de claves e ids, sin PII).
-- Upserts: sin "id" crean; con "id" actualizan solo las claves presentes (las ausentes no cambian).
-- En tenants, settings/templates/faq reemplazan el objeto completo. La invalidación de caché es del cliente.
-- Helpers panel_*: sin EXECUTE para nadie; solo los invocan las funciones definer del mismo dueño.

-- Helpers ------------------------------------------------------------------------------------------

create or replace function panel_invalid(p_field text)
returns void
language plpgsql
volatile
set search_path = public, pg_temp
as $$
begin
  raise exception using errcode = 'P0001', message = 'invalid_input', detail = coalesce(p_field, '');
end;
$$;

-- Tenant existente y rol admin/superadmin.
create or replace function panel_tenant_admin(p_tenant uuid)
returns void
language plpgsql
stable
set search_path = public, pg_temp
as $$
begin
  if p_tenant is null then
    perform panel_invalid('tenant_id');
  end if;
  if coalesce(auth_role(p_tenant), '') not in ('admin', 'superadmin') then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
  if not exists (select 1 from tenants where id = p_tenant) then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
end;
$$;

-- p_obj debe ser objeto y sus claves ⊆ p_allowed (DETAIL = primera clave desconocida, o p_field).
create or replace function panel_check_keys(p_obj jsonb, p_allowed text[], p_field text)
returns void
language plpgsql
volatile
set search_path = public, pg_temp
as $$
declare
  v_bad text;
begin
  if p_obj is null or jsonb_typeof(p_obj) <> 'object' then
    perform panel_invalid(p_field);
  end if;
  select k into v_bad from jsonb_object_keys(p_obj) k where k <> all(p_allowed) order by k limit 1;
  if v_bad is not null then
    perform panel_invalid(v_bad);
  end if;
end;
$$;

-- Validadores de valores jsonb (null JSON solo si p_nullable).
create or replace function panel_j_text(v jsonb, p_min int, p_max int, p_nullable boolean)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select case when v is null then false
              when jsonb_typeof(v) = 'null' then p_nullable
              when jsonb_typeof(v) <> 'string' then false
              else length(btrim(v #>> '{}')) >= p_min and length(v #>> '{}') <= p_max end
$$;

create or replace function panel_j_regex(v jsonb, p_re text, p_nullable boolean)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select case when v is null then false
              when jsonb_typeof(v) = 'null' then p_nullable
              when jsonb_typeof(v) <> 'string' then false
              else (v #>> '{}') ~ p_re end
$$;

create or replace function panel_j_url(v jsonb, p_nullable boolean)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select case when v is null then false
              when jsonb_typeof(v) = 'null' then p_nullable
              when jsonb_typeof(v) <> 'string' then false
              else (v #>> '{}') ~ '^https://\S+$' and length(v #>> '{}') <= 1000 end
$$;

create or replace function panel_j_int(v jsonb, p_min bigint, p_max bigint, p_nullable boolean)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select case when v is null then false
              when jsonb_typeof(v) = 'null' then p_nullable
              when jsonb_typeof(v) <> 'number' then false
              when (v #>> '{}')::numeric <> trunc((v #>> '{}')::numeric) then false
              else (v #>> '{}')::numeric between p_min and p_max end
$$;

create or replace function panel_j_bool(v jsonb)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_typeof(v) = 'boolean', false)
$$;

create or replace function panel_j_enum(v jsonb, p_values text[], p_nullable boolean)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select case when v is null then false
              when jsonb_typeof(v) = 'null' then p_nullable
              when jsonb_typeof(v) <> 'string' then false
              else (v #>> '{}') = any(p_values) end
$$;

create or replace function panel_j_uuid(v jsonb, p_nullable boolean)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select panel_j_regex(v, '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$', p_nullable)
$$;

create or replace function panel_j_ts(v jsonb, p_nullable boolean)
returns boolean
language plpgsql
stable
set search_path = public, pg_temp
as $$
declare
  v_ts timestamptz;
begin
  if v is null then return false; end if;
  if jsonb_typeof(v) = 'null' then return p_nullable; end if;
  if jsonb_typeof(v) <> 'string' or length(v #>> '{}') > 40 then return false; end if;
  begin
    v_ts := (v #>> '{}')::timestamptz;
  exception when others then
    return false;
  end;
  return v_ts is not null and v_ts > '2000-01-01'::timestamptz and v_ts < '2100-01-01'::timestamptz;
end;
$$;

-- Arreglo (no nulo) de ≤ p_count elementos que cumplen el validador indicado.
create or replace function panel_j_int_array(v jsonb, p_min bigint, p_max bigint, p_count int)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select case when v is null or jsonb_typeof(v) <> 'array' then false
              when jsonb_array_length(v) > p_count then false
              else coalesce((select bool_and(panel_j_int(e, p_min, p_max, false)) from jsonb_array_elements(v) e), true) end
$$;

create or replace function panel_j_text_array(v jsonb, p_min int, p_max int, p_count int)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select case when v is null or jsonb_typeof(v) <> 'array' then false
              when jsonb_array_length(v) > p_count then false
              else coalesce((select bool_and(panel_j_text(e, p_min, p_max, false)) from jsonb_array_elements(v) e), true) end
$$;

create or replace function panel_j_url_array(v jsonb, p_count int)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select case when v is null or jsonb_typeof(v) <> 'array' then false
              when jsonb_array_length(v) > p_count then false
              else coalesce((select bool_and(panel_j_url(e, false)) from jsonb_array_elements(v) e), true) end
$$;

-- faq: arreglo ≤ 30 de objetos exactamente {q, a} de texto (q 1–200, a 1–2000).
create or replace function panel_valid_faq(v jsonb)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select case when v is null or jsonb_typeof(v) <> 'array' then false
              when jsonb_array_length(v) > 30 then false
              else coalesce((select bool_and(case when jsonb_typeof(e) <> 'object' then false
                                                  else (select array_agg(k order by k) from jsonb_object_keys(e) k) = array['a', 'q']
                                                       and panel_j_text(e -> 'q', 1, 200, false)
                                                       and panel_j_text(e -> 'a', 1, 2000, false) end)
                             from jsonb_array_elements(v) e), true) end
$$;

-- templates: objeto con claves opcionales reservation, payment_confirmed, reminder (texto ≤ 2000).
create or replace function panel_valid_templates(v jsonb)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select case when v is null or jsonb_typeof(v) <> 'object' then false
              else coalesce((select bool_and(k in ('reservation', 'payment_confirmed', 'reminder')
                                             and panel_j_text(x, 0, 2000, false))
                             from jsonb_each(v) t(k, x)), true) end
$$;

-- settings: objeto con claves ⊆ TenantSettings (lib/tenant-settings.ts) y tipos correctos.
-- reservation_date_timezone: null o un nombre de pg_timezone_names (autoritativo; p. ej.
-- 'America/Guadalajara' no existe ahí y se rechaza).
create or replace function panel_valid_settings(v jsonb)
returns boolean
language plpgsql
stable
set search_path = public, pg_temp
as $$
declare
  v_k text;
  v_x jsonb;
  v_ok boolean;
begin
  if v is null or jsonb_typeof(v) <> 'object' then return false; end if;
  for v_k, v_x in select key, value from jsonb_each(v) loop
    v_ok := case
      when v_k in ('show_verified_badge', 'rotate_phones_in_payments', 'show_whatsapp_in_payments', 'show_folio',
                   'include_previous_unpaid', 'proof_upload_enabled', 'hide_reservation_date_on_ticket',
                   'source_aliases_enabled', 'show_opportunities_in_machine', 'roulette_public',
                   'replace_taken_numbers') then panel_j_bool(v_x)
      when v_k = 'phone_format' then panel_j_enum(v_x, array['north', 'center'], false)
      when v_k = 'after_reserve' then panel_j_enum(v_x, array['whatsapp', 'thank_you', 'ticket'], false)
      when v_k = 'unpaid_label' then panel_j_text(v_x, 0, 60, false)
      when v_k = 'reservation_date_timezone' then
        case when jsonb_typeof(v_x) = 'null' then true
             when jsonb_typeof(v_x) <> 'string' then false
             else exists (select 1 from pg_timezone_names where name = v_x #>> '{}') end
      else false end;
    if not coalesce(v_ok, false) then return false; end if;
  end loop;
  return true;
end;
$$;

-- p_packages: arreglo ≤ 200 de objetos exactamente {qty, total}; qty entero > 0 sin repetir, total ≥ 0.
create or replace function panel_valid_packages(v jsonb)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select case when v is null or jsonb_typeof(v) <> 'array' then false
              when jsonb_array_length(v) > 200 then false
              when not coalesce((select bool_and(case when jsonb_typeof(e) <> 'object' then false
                                                      else (select array_agg(k order by k) from jsonb_object_keys(e) k) = array['qty', 'total']
                                                           and panel_j_int(e -> 'qty', 1, 1000000, false)
                                                           and jsonb_typeof(e -> 'total') = 'number' end)
                                 from jsonb_array_elements(v) e), true) then false
              else coalesce((select bool_and((e ->> 'total')::numeric between 0 and 9999999999.99)
                                    and count(distinct (e ->> 'qty')::numeric) = count(*)
                             from jsonb_array_elements(v) e), true) end
$$;

revoke execute on function
  panel_invalid(text), panel_tenant_admin(uuid), panel_check_keys(jsonb, text[], text),
  panel_j_text(jsonb, int, int, boolean), panel_j_regex(jsonb, text, boolean), panel_j_url(jsonb, boolean),
  panel_j_int(jsonb, bigint, bigint, boolean), panel_j_bool(jsonb), panel_j_enum(jsonb, text[], boolean),
  panel_j_uuid(jsonb, boolean), panel_j_ts(jsonb, boolean), panel_j_int_array(jsonb, bigint, bigint, int),
  panel_j_text_array(jsonb, int, int, int), panel_j_url_array(jsonb, int), panel_valid_faq(jsonb),
  panel_valid_templates(jsonb), panel_valid_settings(jsonb), panel_valid_packages(jsonb)
  from public, anon, authenticated, service_role;

-- Rifas -------------------------------------------------------------------------------------------

-- Crea (sin id) o actualiza (con id del mismo tenant). Al actualizar, la fila se bloquea (for update) antes
-- de escribir: el insert de boletos toma FOR KEY SHARE sobre la rifa (FK), así que el trigger de forma
-- (raffle_has_tickets) ya no puede competir con un apartado concurrente. p_packages: null → sin cambios;
-- arreglo → reemplaza todos los paquetes.
create or replace function admin_upsert_raffle(p_tenant_id uuid, p_raffle jsonb, p_packages jsonb)
returns uuid
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_row raffles;
  v_new raffles;
  v_key text;
  v_val jsonb;
  v_ok boolean;
  v_created boolean := false;
  v_con text;
  v_patch jsonb;
  v_pk boolean := p_packages is not null and jsonb_typeof(p_packages) <> 'null';
begin
  perform panel_tenant_admin(p_tenant_id);
  perform panel_check_keys(p_raffle, array['id', 'code', 'name', 'title', 'total_tickets', 'digits', 'start_from',
    'draw_date', 'date_mode', 'is_active', 'is_ready_for_sale', 'opportunity_type', 'opportunity_offsets', 'is_sign',
    'is_free', 'free_redirect_whatsapp', 'reservation_minutes', 'show_taken', 'max_per_reservation', 'prize_images',
    'ticket_prize_image', 'prize_html', 'reserved_ticket_message', 'extra_message', 'reminder_1', 'reminder_2',
    'currency'], 'raffle');
  if p_raffle ? 'id' then
    if not panel_j_uuid(p_raffle -> 'id', false) then
      perform panel_invalid('id');
    end if;
    v_id := (p_raffle ->> 'id')::uuid;
  end if;
  v_patch := p_raffle - 'id';

  for v_key, v_val in select key, value from jsonb_each(v_patch) loop
    v_ok := case
      when v_key = 'code' then panel_j_regex(v_val, '^[A-Za-z0-9_-]{1,30}$', false)
      when v_key = 'name' then panel_j_text(v_val, 1, 100, false)
      when v_key = 'title' then panel_j_text(v_val, 1, 200, false)
      when v_key = 'total_tickets' then panel_j_int(v_val, 1, 1000000, false)
      when v_key = 'digits' then panel_j_int(v_val, 1, 10, false)
      when v_key = 'start_from' then panel_j_int(v_val, 0, 1000000000, false)
      when v_key = 'draw_date' then panel_j_ts(v_val, true)
      when v_key = 'date_mode' then panel_j_enum(v_val, array['DATE', 'SOLD_OUT'], false)
      when v_key in ('is_active', 'is_ready_for_sale', 'is_sign', 'is_free', 'free_redirect_whatsapp', 'show_taken')
        then panel_j_bool(v_val)
      when v_key = 'opportunity_type' then panel_j_enum(v_val, array['direct', 'inverse', 'mixed'], false)
      when v_key = 'opportunity_offsets' then panel_j_int_array(v_val, 0, 100000000, 20)
      when v_key = 'reservation_minutes' then panel_j_int(v_val, 1, 525600, true)
      when v_key = 'max_per_reservation' then panel_j_int(v_val, 1, 100000, false)
      when v_key = 'prize_images' then panel_j_url_array(v_val, 20)
      when v_key = 'ticket_prize_image' then panel_j_url(v_val, true)
      when v_key = 'prize_html' then panel_j_text(v_val, 0, 50000, true)
      when v_key in ('reserved_ticket_message', 'extra_message', 'reminder_1', 'reminder_2')
        then panel_j_text(v_val, 0, 2000, true)
      when v_key = 'currency' then panel_j_regex(v_val, '^[A-Z]{3}$', false)
      else false end;
    if not coalesce(v_ok, false) then
      perform panel_invalid(v_key);
    end if;
  end loop;
  if v_pk and not panel_valid_packages(p_packages) then
    perform panel_invalid('packages');
  end if;

  if v_id is null then
    foreach v_key in array array['code', 'name', 'title', 'total_tickets', 'digits'] loop
      if not v_patch ? v_key then
        perform panel_invalid(v_key);
      end if;
    end loop;
    v_new := jsonb_populate_record(null::raffles, v_patch);
    v_new.start_from := coalesce(v_new.start_from, 1);
  else
    select * into v_row from raffles where id = v_id for update;
    if not found then
      raise exception using errcode = 'P0001', message = 'not_found';
    end if;
    if v_row.tenant_id <> p_tenant_id then
      raise exception using errcode = 'P0001', message = 'forbidden';
    end if;
    v_new := jsonb_populate_record(v_row, v_patch);
  end if;

  if v_new.digits < length((v_new.start_from::bigint + v_new.total_tickets - 1)::text) then
    perform panel_invalid('digits');
  end if;
  if exists (select 1 from raffles where tenant_id = p_tenant_id and lower(code) = lower(v_new.code)
             and id is distinct from v_id) then
    perform panel_invalid('code');
  end if;

  begin
    if v_id is null then
      insert into raffles(tenant_id, code, name, title, total_tickets, digits, start_from)
      values (p_tenant_id, v_new.code, v_new.name, v_new.title, v_new.total_tickets, v_new.digits, v_new.start_from)
      returning * into v_row;
      v_id := v_row.id;
      v_created := true;
      v_new := jsonb_populate_record(v_row, v_patch);
    end if;
    update raffles set
      code = v_new.code, name = v_new.name, title = v_new.title, total_tickets = v_new.total_tickets,
      digits = v_new.digits, start_from = v_new.start_from, draw_date = v_new.draw_date, date_mode = v_new.date_mode,
      is_active = v_new.is_active, is_ready_for_sale = v_new.is_ready_for_sale,
      opportunity_type = v_new.opportunity_type, opportunity_offsets = v_new.opportunity_offsets,
      is_sign = v_new.is_sign, is_free = v_new.is_free, free_redirect_whatsapp = v_new.free_redirect_whatsapp,
      reservation_minutes = v_new.reservation_minutes, show_taken = v_new.show_taken,
      max_per_reservation = v_new.max_per_reservation, prize_images = v_new.prize_images,
      ticket_prize_image = v_new.ticket_prize_image, prize_html = v_new.prize_html,
      reserved_ticket_message = v_new.reserved_ticket_message, extra_message = v_new.extra_message,
      reminder_1 = v_new.reminder_1, reminder_2 = v_new.reminder_2, currency = v_new.currency
    where id = v_id;
  exception when unique_violation then
    get stacked diagnostics v_con = constraint_name;
    if v_con = 'raffles_tenant_code_uq' then
      perform panel_invalid('code');
    end if;
    raise;
  end;

  if v_pk then
    delete from raffle_price_packages where raffle_id = v_id;
    insert into raffle_price_packages(tenant_id, raffle_id, qty, total)
    select p_tenant_id, v_id, (e ->> 'qty')::numeric::int, (e ->> 'total')::numeric
    from jsonb_array_elements(p_packages) e;
  end if;

  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (p_tenant_id, auth.uid(), case when v_created then 'create_raffle' else 'update_raffle' end, 'raffle',
          v_id::text,
          jsonb_build_object('keys', (select coalesce(jsonb_agg(k order by k), '[]') from jsonb_object_keys(v_patch) k),
                             'packages', case when v_pk then jsonb_array_length(p_packages) end));
  return v_id;
end;
$$;

-- Tenant ------------------------------------------------------------------------------------------

create or replace function admin_update_tenant(p_tenant_id uuid, p_patch jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_row tenants;
  v_new tenants;
  v_key text;
  v_val jsonb;
  v_ok boolean;
begin
  perform panel_tenant_admin(p_tenant_id);
  perform panel_check_keys(p_patch, array['name', 'logo_url', 'brand_color', 'invert_color', 'phone_country_code',
    'primary_phone', 'facebook_id', 'instagram_id', 'whatsapp_channel_url', 'payment_warning_text', 'faq',
    'privacy_notice_html', 'allowed_states', 'settings', 'templates'], 'patch');

  for v_key, v_val in select key, value from jsonb_each(p_patch) loop
    v_ok := case
      when v_key = 'name' then panel_j_text(v_val, 1, 100, false)
      when v_key = 'logo_url' then panel_j_url(v_val, true)
      when v_key = 'brand_color' then panel_j_regex(v_val, '^#[0-9A-Fa-f]{6}$', true)
      when v_key = 'invert_color' then panel_j_bool(v_val)
      when v_key = 'phone_country_code' then panel_j_regex(v_val, '^[0-9]{1,3}$', false)
      when v_key = 'primary_phone' then panel_j_regex(v_val, '^[0-9]{10}$', true)
      when v_key in ('facebook_id', 'instagram_id') then panel_j_regex(v_val, '^[A-Za-z0-9._]{1,60}$', true)
      when v_key = 'whatsapp_channel_url' then panel_j_url(v_val, true)
      when v_key = 'payment_warning_text' then panel_j_text(v_val, 0, 2000, true)
      when v_key = 'faq' then panel_valid_faq(v_val)
      when v_key = 'privacy_notice_html' then panel_j_text(v_val, 0, 50000, true)
      when v_key = 'allowed_states' then panel_j_text_array(v_val, 1, 60, 40)
      when v_key = 'settings' then panel_valid_settings(v_val)
      when v_key = 'templates' then panel_valid_templates(v_val)
      else false end;
    if not coalesce(v_ok, false) then
      perform panel_invalid(v_key);
    end if;
  end loop;

  select * into v_row from tenants where id = p_tenant_id for update;
  v_new := jsonb_populate_record(v_row, p_patch);
  update tenants set
    name = v_new.name, logo_url = v_new.logo_url, brand_color = v_new.brand_color, invert_color = v_new.invert_color,
    phone_country_code = v_new.phone_country_code, primary_phone = v_new.primary_phone,
    facebook_id = v_new.facebook_id, instagram_id = v_new.instagram_id,
    whatsapp_channel_url = v_new.whatsapp_channel_url, payment_warning_text = v_new.payment_warning_text,
    faq = v_new.faq, privacy_notice_html = v_new.privacy_notice_html, allowed_states = v_new.allowed_states,
    settings = v_new.settings, templates = v_new.templates
  where id = p_tenant_id;

  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (p_tenant_id, auth.uid(), 'update_tenant', 'tenant', p_tenant_id::text,
          jsonb_build_object('keys', (select coalesce(jsonb_agg(k order by k), '[]') from jsonb_object_keys(p_patch) k)));
end;
$$;

-- Vendedores --------------------------------------------------------------------------------------

-- p_seller: {id?, name (1–60), phone (10 dígitos), in_rotation, sort_order}. Al crear: name y phone
-- obligatorios; sort_order por defecto = máximo + 1.
create or replace function admin_upsert_seller(p_tenant_id uuid, p_seller jsonb)
returns uuid
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_row sellers;
  v_new sellers;
  v_patch jsonb;
  v_key text;
  v_val jsonb;
  v_ok boolean;
  v_created boolean := false;
begin
  perform panel_tenant_admin(p_tenant_id);
  perform panel_check_keys(p_seller, array['id', 'name', 'phone', 'in_rotation', 'sort_order'], 'seller');
  if p_seller ? 'id' then
    if not panel_j_uuid(p_seller -> 'id', false) then
      perform panel_invalid('id');
    end if;
    v_id := (p_seller ->> 'id')::uuid;
  end if;
  v_patch := p_seller - 'id';
  for v_key, v_val in select key, value from jsonb_each(v_patch) loop
    v_ok := case
      when v_key = 'name' then panel_j_text(v_val, 1, 60, false)
      when v_key = 'phone' then panel_j_regex(v_val, '^[0-9]{10}$', false)
      when v_key = 'in_rotation' then panel_j_bool(v_val)
      when v_key = 'sort_order' then panel_j_int(v_val, 0, 1000000, false)
      else false end;
    if not coalesce(v_ok, false) then
      perform panel_invalid(v_key);
    end if;
  end loop;

  if v_id is null then
    foreach v_key in array array['name', 'phone'] loop
      if not v_patch ? v_key then
        perform panel_invalid(v_key);
      end if;
    end loop;
    insert into sellers(tenant_id, name, phone, sort_order)
    values (p_tenant_id, v_patch ->> 'name', v_patch ->> 'phone',
            coalesce((select max(sort_order) + 1 from sellers where tenant_id = p_tenant_id), 1))
    returning * into v_row;
    v_id := v_row.id;
    v_created := true;
  else
    select * into v_row from sellers where id = v_id for update;
    if not found then
      raise exception using errcode = 'P0001', message = 'not_found';
    end if;
    if v_row.tenant_id <> p_tenant_id then
      raise exception using errcode = 'P0001', message = 'forbidden';
    end if;
  end if;
  v_new := jsonb_populate_record(v_row, v_patch);
  update sellers set name = v_new.name, phone = v_new.phone, in_rotation = v_new.in_rotation,
                     sort_order = v_new.sort_order
  where id = v_id;

  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (p_tenant_id, auth.uid(), case when v_created then 'create_seller' else 'update_seller' end, 'seller',
          v_id::text,
          jsonb_build_object('keys', (select coalesce(jsonb_agg(k order by k), '[]') from jsonb_object_keys(v_patch) k)));
  return v_id;
end;
$$;

-- Con un usuario (members) vinculado → invalid_input 'seller_has_user' (primero se quita el usuario).
-- Boletos y reservas conservan su historial con seller_id null (FKs on delete set null).
create or replace function admin_delete_seller(p_seller_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant uuid;
begin
  select tenant_id into v_tenant from sellers where id = p_seller_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  perform panel_tenant_admin(v_tenant);
  if exists (select 1 from members where seller_id = p_seller_id) then
    perform panel_invalid('seller_has_user');
  end if;
  delete from sellers where id = p_seller_id;
  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_tenant, auth.uid(), 'delete_seller', 'seller', p_seller_id::text, '{}'::jsonb);
end;
$$;

-- Reemplaza los vendedores de la rifa. Ids distintos, no nulos, ≤ 200 y del tenant de la rifa.
create or replace function admin_set_raffle_sellers(p_raffle_id uuid, p_seller_ids uuid[])
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_ctx record;
  v_n int := coalesce(cardinality(p_seller_ids), 0);
begin
  select * into v_ctx from panel_raffle_access(p_raffle_id, false);
  if p_seller_ids is null or v_n > 200 or array_position(p_seller_ids, null) is not null
     or (select count(distinct s) from unnest(p_seller_ids) s) <> v_n
     or (select count(*) from sellers where id = any(p_seller_ids) and tenant_id = v_ctx.o_tenant) <> v_n then
    perform panel_invalid('seller_ids');
  end if;
  delete from raffle_sellers where raffle_id = p_raffle_id;
  insert into raffle_sellers(tenant_id, raffle_id, seller_id)
  select v_ctx.o_tenant, p_raffle_id, s from unnest(p_seller_ids) s;
  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_ctx.o_tenant, auth.uid(), 'set_raffle_sellers', 'raffle', p_raffle_id::text,
          jsonb_build_object('seller_ids', to_jsonb(p_seller_ids)));
end;
$$;

-- Cuentas de pago ---------------------------------------------------------------------------------

create or replace function admin_upsert_payment_account(p_tenant_id uuid, p_account jsonb)
returns uuid
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_row payment_accounts;
  v_new payment_accounts;
  v_patch jsonb;
  v_key text;
  v_val jsonb;
  v_ok boolean;
  v_created boolean := false;
begin
  perform panel_tenant_admin(p_tenant_id);
  perform panel_check_keys(p_account, array['id', 'type', 'bank', 'number', 'holder_name', 'clabe', 'account',
    'address', 'note', 'sort_order', 'active'], 'account');
  if p_account ? 'id' then
    if not panel_j_uuid(p_account -> 'id', false) then
      perform panel_invalid('id');
    end if;
    v_id := (p_account ->> 'id')::uuid;
  end if;
  v_patch := p_account - 'id';
  for v_key, v_val in select key, value from jsonb_each(v_patch) loop
    v_ok := case
      when v_key = 'type' then panel_j_enum(v_val, array['card', 'oxxo', 'transfer', 'usa'], false)
      when v_key in ('bank', 'number', 'account') then panel_j_text(v_val, 0, 100, true)
      when v_key = 'holder_name' then panel_j_text(v_val, 0, 120, true)
      when v_key = 'clabe' then panel_j_regex(v_val, '^[0-9]{18}$', true)
      when v_key = 'address' then panel_j_text(v_val, 0, 300, true)
      when v_key = 'note' then panel_j_text(v_val, 0, 500, true)
      when v_key = 'sort_order' then panel_j_int(v_val, 0, 1000000, false)
      when v_key = 'active' then panel_j_bool(v_val)
      else false end;
    if not coalesce(v_ok, false) then
      perform panel_invalid(v_key);
    end if;
  end loop;

  if v_id is null then
    if not v_patch ? 'type' then
      perform panel_invalid('type');
    end if;
    insert into payment_accounts(tenant_id, type, sort_order)
    values (p_tenant_id, v_patch ->> 'type',
            coalesce((select max(sort_order) + 1 from payment_accounts where tenant_id = p_tenant_id), 1))
    returning * into v_row;
    v_id := v_row.id;
    v_created := true;
  else
    select * into v_row from payment_accounts where id = v_id for update;
    if not found then
      raise exception using errcode = 'P0001', message = 'not_found';
    end if;
    if v_row.tenant_id <> p_tenant_id then
      raise exception using errcode = 'P0001', message = 'forbidden';
    end if;
  end if;
  v_new := jsonb_populate_record(v_row, v_patch);
  update payment_accounts set type = v_new.type, bank = v_new.bank, number = v_new.number,
    holder_name = v_new.holder_name, clabe = v_new.clabe, account = v_new.account, address = v_new.address,
    note = v_new.note, sort_order = v_new.sort_order, active = v_new.active
  where id = v_id;

  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (p_tenant_id, auth.uid(), case when v_created then 'create_payment_account' else 'update_payment_account' end,
          'payment_account', v_id::text,
          jsonb_build_object('keys', (select coalesce(jsonb_agg(k order by k), '[]') from jsonb_object_keys(v_patch) k)));
  return v_id;
end;
$$;

create or replace function admin_delete_payment_account(p_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant uuid;
begin
  select tenant_id into v_tenant from payment_accounts where id = p_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  perform panel_tenant_admin(v_tenant);
  delete from payment_accounts where id = p_id;
  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_tenant, auth.uid(), 'delete_payment_account', 'payment_account', p_id::text, '{}'::jsonb);
end;
$$;

-- Portadas ----------------------------------------------------------------------------------------

-- p_cover: {id?, image_url (https, obligatorio al crear), raffle_id (null o rifa del tenant), sort_order}.
create or replace function admin_upsert_cover(p_tenant_id uuid, p_cover jsonb)
returns uuid
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_row covers;
  v_new covers;
  v_patch jsonb;
  v_key text;
  v_val jsonb;
  v_ok boolean;
  v_created boolean := false;
begin
  perform panel_tenant_admin(p_tenant_id);
  perform panel_check_keys(p_cover, array['id', 'image_url', 'raffle_id', 'sort_order'], 'cover');
  if p_cover ? 'id' then
    if not panel_j_uuid(p_cover -> 'id', false) then
      perform panel_invalid('id');
    end if;
    v_id := (p_cover ->> 'id')::uuid;
  end if;
  v_patch := p_cover - 'id';
  for v_key, v_val in select key, value from jsonb_each(v_patch) loop
    v_ok := case
      when v_key = 'image_url' then panel_j_url(v_val, false)
      when v_key = 'raffle_id' then panel_j_uuid(v_val, true)
      when v_key = 'sort_order' then panel_j_int(v_val, 0, 1000000, false)
      else false end;
    if not coalesce(v_ok, false) then
      perform panel_invalid(v_key);
    end if;
  end loop;
  if jsonb_typeof(v_patch -> 'raffle_id') = 'string'
     and not exists (select 1 from raffles where id = (v_patch ->> 'raffle_id')::uuid and tenant_id = p_tenant_id) then
    perform panel_invalid('raffle_id');
  end if;

  if v_id is null then
    if not v_patch ? 'image_url' then
      perform panel_invalid('image_url');
    end if;
    insert into covers(tenant_id, image_url, sort_order)
    values (p_tenant_id, v_patch ->> 'image_url',
            coalesce((select max(sort_order) + 1 from covers where tenant_id = p_tenant_id), 1))
    returning * into v_row;
    v_id := v_row.id;
    v_created := true;
  else
    select * into v_row from covers where id = v_id for update;
    if not found then
      raise exception using errcode = 'P0001', message = 'not_found';
    end if;
    if v_row.tenant_id <> p_tenant_id then
      raise exception using errcode = 'P0001', message = 'forbidden';
    end if;
  end if;
  v_new := jsonb_populate_record(v_row, v_patch);
  update covers set image_url = v_new.image_url, raffle_id = v_new.raffle_id, sort_order = v_new.sort_order
  where id = v_id;

  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (p_tenant_id, auth.uid(), case when v_created then 'create_cover' else 'update_cover' end, 'cover',
          v_id::text,
          jsonb_build_object('keys', (select coalesce(jsonb_agg(k order by k), '[]') from jsonb_object_keys(v_patch) k)));
  return v_id;
end;
$$;

create or replace function admin_delete_cover(p_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant uuid;
begin
  select tenant_id into v_tenant from covers where id = p_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  perform panel_tenant_admin(v_tenant);
  delete from covers where id = p_id;
  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_tenant, auth.uid(), 'delete_cover', 'cover', p_id::text, '{}'::jsonb);
end;
$$;

-- Orden -------------------------------------------------------------------------------------------

-- sort_order = posición (1-based) de cada id. Ids distintos, no nulos, 1–500, todos existentes
-- (si no → not_found), con rol admin en el tenant de cada uno (si no → forbidden) y de un solo tenant
-- (si no → invalid_input 'ids').
create or replace function admin_reorder(p_table text, p_ids uuid[])
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_n int := coalesce(cardinality(p_ids), 0);
  v_tenants uuid[];
  v_count int;
  v_t uuid;
begin
  if p_table is null or p_table not in ('covers', 'payment_accounts', 'sellers') then
    perform panel_invalid('table');
  end if;
  if v_n = 0 or v_n > 500 or array_position(p_ids, null) is not null
     or (select count(distinct i) from unnest(p_ids) i) <> v_n then
    perform panel_invalid('ids');
  end if;
  execute format('select array_agg(distinct tenant_id), count(*) from %I where id = any($1)', p_table)
    into v_tenants, v_count using p_ids;
  if v_count <> v_n then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  foreach v_t in array v_tenants loop
    perform panel_tenant_admin(v_t);
  end loop;
  if cardinality(v_tenants) <> 1 then
    perform panel_invalid('ids');
  end if;
  execute format('update %I x set sort_order = u.ord::int from unnest($1) with ordinality u(id, ord) where x.id = u.id',
                 p_table) using p_ids;
  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_tenants[1], auth.uid(), 'reorder', p_table, null, jsonb_build_object('ids', to_jsonb(p_ids)));
end;
$$;

-- Contactos ---------------------------------------------------------------------------------------

-- name obligatorio; name/last_name/state en mayúsculas, recortados, ≤ 60 ('' → null para last_name/state).
create or replace function admin_update_contact(p_contact_id uuid, p_name text, p_last_name text, p_state text)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant uuid;
  v_name text := upper(btrim(coalesce(p_name, '')));
  v_last_name text := nullif(upper(btrim(coalesce(p_last_name, ''))), '');
  v_state text := nullif(upper(btrim(coalesce(p_state, ''))), '');
begin
  select tenant_id into v_tenant from contacts where id = p_contact_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  perform panel_tenant_admin(v_tenant);
  if v_name = '' or length(v_name) > 60 then
    perform panel_invalid('name');
  end if;
  if length(coalesce(v_last_name, '')) > 60 then
    perform panel_invalid('last_name');
  end if;
  if length(coalesce(v_state, '')) > 60 then
    perform panel_invalid('state');
  end if;
  update contacts set name = v_name, last_name = v_last_name, state = v_state where id = p_contact_id;
  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_tenant, auth.uid(), 'update_contact', 'contact', p_contact_id::text, '{}'::jsonb);
end;
$$;

create or replace function admin_set_contact_blocked(p_contact_id uuid, p_blocked boolean)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant uuid;
begin
  select tenant_id into v_tenant from contacts where id = p_contact_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  perform panel_tenant_admin(v_tenant);
  if p_blocked is null then
    perform panel_invalid('blocked');
  end if;
  update contacts set blocked = p_blocked where id = p_contact_id;
  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_tenant, auth.uid(), 'set_contact_blocked', 'contact', p_contact_id::text,
          jsonb_build_object('blocked', p_blocked));
end;
$$;

-- Privilegios ------------------------------------------------------------------------------------
revoke execute on function
  admin_upsert_raffle(uuid, jsonb, jsonb), admin_update_tenant(uuid, jsonb),
  admin_upsert_seller(uuid, jsonb), admin_delete_seller(uuid), admin_set_raffle_sellers(uuid, uuid[]),
  admin_upsert_payment_account(uuid, jsonb), admin_delete_payment_account(uuid),
  admin_upsert_cover(uuid, jsonb), admin_delete_cover(uuid), admin_reorder(text, uuid[]),
  admin_update_contact(uuid, text, text, text), admin_set_contact_blocked(uuid, boolean)
  from public, anon;
grant execute on function
  admin_upsert_raffle(uuid, jsonb, jsonb), admin_update_tenant(uuid, jsonb),
  admin_upsert_seller(uuid, jsonb), admin_delete_seller(uuid), admin_set_raffle_sellers(uuid, uuid[]),
  admin_upsert_payment_account(uuid, jsonb), admin_delete_payment_account(uuid),
  admin_upsert_cover(uuid, jsonb), admin_delete_cover(uuid), admin_reorder(text, uuid[]),
  admin_update_contact(uuid, text, text, text), admin_set_contact_blocked(uuid, boolean)
  to authenticated;
