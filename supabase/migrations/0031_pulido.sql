-- Plan 5 · Task 7b: pulido arrastrado de revisiones.
-- Las funciones copiadas son copias exactas de su última versión con solo los cambios indicados en su
-- comentario; firmas, security definer, search_path y grants sin cambios (se repiten al final).
--
-- 1. Imágenes: admin_upsert_raffle y admin_update_tenant validan solo las URLs de imagen que CAMBIAN. Un
--    valor igual al guardado (p. ej. una URL antigua o de otro proyecto) pasa tal cual; uno nuevo debe ser
--    del bucket propio (panel_asset_url_ok, 0027). En prize_images la regla es por elemento.
-- 2. Búsqueda de participantes sin acentos: unaccent (esquema extensions) + columna generada
--    contacts.search_name (nombre y apellido sin acentos) que el panel filtra con ILIKE.
-- 3. super_add_domain: el dominio nuevo es principal si el cliente no tiene NINGÚN principal (antes: solo si
--    no tenía dominios).
-- 4. admin_roulette_spin: si los boletos pagados cambian entre el conteo y la elección, error propio
--    'spin_retry' (antes 'no_paid_tickets', engañoso).

-- 1. Helpers de imagen conservada (sin EXECUTE para nadie) -------------------------------------------

-- URL de imagen: igual a la guardada (p_old) o del bucket propio del cliente.
create or replace function panel_j_asset_url_kept(v jsonb, p_tenant uuid, p_nullable boolean, p_old text)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select case when v is not null and jsonb_typeof(v) = 'string' and p_old is not null and v #>> '{}' = p_old then true
              else panel_j_asset_url(v, p_tenant, p_nullable) end
$$;

-- Lista de URLs de imagen: cada elemento igual a uno de los guardados (p_old) o del bucket propio.
create or replace function panel_j_asset_url_array_kept(v jsonb, p_tenant uuid, p_count int, p_old text[])
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select case when v is null or jsonb_typeof(v) <> 'array' then false
              when jsonb_array_length(v) > p_count then false
              else coalesce((select bool_and(panel_j_asset_url_kept(e, p_tenant, false, case
                               when jsonb_typeof(e) = 'string' and (e #>> '{}') = any(coalesce(p_old, '{}'))
                               then e #>> '{}' end))
                             from jsonb_array_elements(v) e), true) end
$$;

-- admin_upsert_raffle: copia exacta de 0028_drop_unused.sql; único cambio: prize_images y ticket_prize_image
-- con panel_j_asset_url(_array)_kept (los valores ya guardados en la rifa pasan sin validar).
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
    'is_free', 'reservation_minutes', 'show_taken', 'max_per_reservation', 'prize_images',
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
      when v_key in ('is_active', 'is_ready_for_sale', 'is_sign', 'is_free', 'show_taken')
        then panel_j_bool(v_val)
      when v_key = 'opportunity_type' then panel_j_enum(v_val, array['direct', 'inverse', 'mixed'], false)
      when v_key = 'opportunity_offsets' then panel_j_int_array(v_val, 0, 100000000, 20)
      when v_key = 'reservation_minutes' then panel_j_int(v_val, 1, 525600, true)
      when v_key = 'max_per_reservation' then panel_j_int(v_val, 1, 100000, false)
      when v_key = 'prize_images' then panel_j_asset_url_array_kept(v_val, p_tenant_id, 20,
        (select r.prize_images from raffles r where r.id = v_id and r.tenant_id = p_tenant_id))
      when v_key = 'ticket_prize_image' then panel_j_asset_url_kept(v_val, p_tenant_id, true,
        (select r.ticket_prize_image from raffles r where r.id = v_id and r.tenant_id = p_tenant_id))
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
      is_sign = v_new.is_sign, is_free = v_new.is_free,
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

-- admin_update_tenant: copia exacta de 0028_drop_unused.sql; único cambio: logo_url con panel_j_asset_url_kept
-- (el logo ya guardado pasa sin validar).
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
    'privacy_notice_html', 'allowed_states', 'settings'], 'patch');

  for v_key, v_val in select key, value from jsonb_each(p_patch) loop
    v_ok := case
      when v_key = 'name' then panel_j_text(v_val, 1, 100, false)
      when v_key = 'logo_url' then panel_j_asset_url_kept(v_val, p_tenant_id, true,
        (select t.logo_url from tenants t where t.id = p_tenant_id))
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
    settings = v_new.settings
  where id = p_tenant_id;

  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (p_tenant_id, auth.uid(), 'update_tenant', 'tenant', p_tenant_id::text,
          jsonb_build_object('keys', (select coalesce(jsonb_agg(k order by k), '[]') from jsonb_object_keys(p_patch) k)));
end;
$$;

-- 2. Búsqueda sin acentos -------------------------------------------------------------------------

create extension if not exists unaccent with schema extensions;

-- unaccent con el diccionario explícito: inmutable (no depende de search_path), apta para una columna
-- generada. Sin EXECUTE para anon/authenticated; service_role la necesita para escribir contacts directo.
create or replace function unaccent_immutable(p text)
returns text
language sql
immutable
parallel safe
strict
set search_path = ''
as $$
  select extensions.unaccent('extensions.unaccent'::regdictionary, p)
$$;

alter table contacts
  add column search_name text generated always as
    (unaccent_immutable(coalesce(name, '') || ' ' || coalesce(last_name, ''))) stored;

-- 3. super_add_domain -----------------------------------------------------------------------------

-- super_add_domain: copia exacta de 0024_superadmin.sql; único cambio: principal si el cliente no tiene
-- ningún dominio principal.
create or replace function super_add_domain(p_tenant_id uuid, p_domain text)
returns uuid
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_domain text := normalize_domain(p_domain);
  v_id uuid;
begin
  perform super_require();
  if v_domain is null then
    perform panel_invalid('domain');
  end if;
  perform 1 from tenants where id = p_tenant_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  if exists (select 1 from tenant_domains where domain = v_domain) then
    perform panel_invalid('domain');
  end if;
  begin
    insert into tenant_domains(tenant_id, domain, is_primary)
    values (p_tenant_id, v_domain, not exists (select 1 from tenant_domains where tenant_id = p_tenant_id and is_primary))
    returning id into v_id;
  exception when unique_violation then
    perform panel_invalid('domain');
  end;
  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (p_tenant_id, auth.uid(), 'super_add_domain', 'tenant_domain', v_id::text,
          jsonb_build_object('domain', v_domain));
  return v_id;
end;
$$;

-- 4. admin_roulette_spin --------------------------------------------------------------------------

-- admin_roulette_spin: copia exacta de 0024_superadmin.sql; único cambio: sin boleto en el desplazamiento
-- elegido (se liberó uno entre el conteo y la elección) → 'spin_retry'.
create or replace function admin_roulette_spin(p_raffle_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_ctx record;
  v_total int;
  v_idx bigint;
  v_t record;
  v_holder text;
  v_id uuid;
begin
  select * into v_ctx from panel_raffle_write_access(p_raffle_id, false);

  select count(*) into v_total from tickets where raffle_id = p_raffle_id and status = 'paid';
  if v_total = 0 then
    raise exception using errcode = 'P0001', message = 'no_paid_tickets';
  end if;

  v_idx := abs((('x' || encode(extensions.gen_random_bytes(8), 'hex'))::bit(64)::bigint) % v_total);

  select t.number, t.sign, t.contact_id into v_t
  from tickets t
  where t.raffle_id = p_raffle_id and t.status = 'paid'
  order by t.sign, t.number
  offset v_idx limit 1;
  if not found then
    raise exception using errcode = 'P0001', message = 'spin_retry';
  end if;

  select btrim(mask_name(c.name) || ' ' || mask_name(c.last_name)) into v_holder
  from contacts c where c.id = v_t.contact_id and c.tenant_id = v_ctx.o_tenant;
  v_holder := coalesce(v_holder, '');

  insert into roulette_draws(tenant_id, raffle_id, number, sign, contact_id, holder_masked, created_by)
  values (v_ctx.o_tenant, p_raffle_id, v_t.number, v_t.sign, v_t.contact_id, v_holder, auth.uid())
  returning id into v_id;

  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_ctx.o_tenant, auth.uid(), 'roulette_spin', 'raffle', p_raffle_id::text,
          jsonb_build_object('draw_id', v_id, 'number', v_t.number, 'sign', v_t.sign, 'total_paid', v_total));

  return jsonb_build_object('draw_id', v_id, 'number', v_t.number, 'sign', v_t.sign,
                            'holder_masked', v_holder, 'total_paid', v_total);
end;
$$;

-- Grants (sin cambios en las copiadas) ---------------------------------------------------------------

revoke execute on function panel_j_asset_url_kept(jsonb, uuid, boolean, text),
  panel_j_asset_url_array_kept(jsonb, uuid, int, text[]) from public, anon, authenticated, service_role;
revoke execute on function unaccent_immutable(text) from public, anon, authenticated;
grant execute on function unaccent_immutable(text) to service_role;

revoke execute on function admin_upsert_raffle(uuid, jsonb, jsonb), admin_update_tenant(uuid, jsonb) from public, anon;
grant execute on function admin_upsert_raffle(uuid, jsonb, jsonb), admin_update_tenant(uuid, jsonb) to authenticated;

revoke execute on function super_add_domain(uuid, text) from public, anon;
grant execute on function super_add_domain(uuid, text) to authenticated;

revoke execute on function admin_roulette_spin(uuid) from public, anon, service_role;
grant execute on function admin_roulette_spin(uuid) to authenticated;
