-- Plan 5 · Task 3: limpieza de columnas y claves sin uso tras el cambio de producto (spec §13).
-- Las funciones copiadas son copias exactas de su última versión con solo los cambios indicados en su
-- comentario; firmas, security definer, search_path y grants sin cambios (se repiten al final).
--
-- 1. tenants.settings: se quitan las claves after_reserve e include_previous_unpaid (solo afectaban los
--    mensajes de WhatsApp, retirados). panel_valid_settings ya no las acepta.
-- 2. raffles.free_redirect_whatsapp: sin uso (las rifas gratis siempre redirigen al boleto). Se quita de
--    admin_upsert_raffle y de la vista public_raffles antes de borrar la columna.
-- 3. tenants.templates: sin uso (no hay mensajes de WhatsApp de apartado/pago). Se quita de
--    admin_update_tenant y se borra panel_valid_templates.

-- 1. settings ------------------------------------------------------------------------------------

-- panel_valid_settings: copia exacta de 0017_admin_config.sql; único cambio: sin after_reserve ni
-- include_previous_unpaid.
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
                   'proof_upload_enabled', 'hide_reservation_date_on_ticket',
                   'source_aliases_enabled', 'show_opportunities_in_machine', 'roulette_public',
                   'replace_taken_numbers') then panel_j_bool(v_x)
      when v_k = 'phone_format' then panel_j_enum(v_x, array['north', 'center'], false)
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

update tenants set settings = settings - 'after_reserve' - 'include_previous_unpaid'
where settings ? 'after_reserve' or settings ? 'include_previous_unpaid';

-- 2. raffles.free_redirect_whatsapp ---------------------------------------------------------------

-- admin_upsert_raffle: copia exacta de 0027_integrity.sql; único cambio: sin free_redirect_whatsapp.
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
      when v_key = 'prize_images' then panel_j_asset_url_array(v_val, p_tenant_id, 20)
      when v_key = 'ticket_prize_image' then panel_j_asset_url(v_val, p_tenant_id, true)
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

-- public_raffles: misma definición que 0002_rls.sql sin free_redirect_whatsapp (una vista no puede quitar
-- columnas con create or replace). Sin dependientes; mismos grants (los default privileges ya excluyen a
-- anon/authenticated).
drop view public_raffles;
create view public_raffles with (security_invoker = false) as
  select r.id, r.tenant_id, r.code, r.name, r.title, r.total_tickets, r.digits, r.start_from,
         r.draw_date, r.date_mode, r.is_active, r.opportunity_type, r.opportunity_offsets,
         r.is_sign, r.is_free, r.show_taken, r.max_per_reservation,
         r.prize_images, r.ticket_prize_image, r.prize_html, r.winner_name, r.winner_ticket,
         r.winner_image, r.currency
  from raffles r join tenants t on t.id = r.tenant_id
  where r.is_ready_for_sale and t.status = 'active';
grant select on public_raffles to anon, authenticated;

alter table raffles drop column free_redirect_whatsapp;

-- 3. tenants.templates ----------------------------------------------------------------------------

-- admin_update_tenant: copia exacta de 0027_integrity.sql; único cambio: sin templates.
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
      when v_key = 'logo_url' then panel_j_asset_url(v_val, p_tenant_id, true)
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

drop function panel_valid_templates(jsonb);

alter table tenants drop column templates;

-- Grants (sin cambios) -------------------------------------------------------------------------------

revoke execute on function panel_valid_settings(jsonb) from public, anon, authenticated, service_role;

revoke execute on function admin_upsert_raffle(uuid, jsonb, jsonb), admin_update_tenant(uuid, jsonb) from public, anon;
grant execute on function admin_upsert_raffle(uuid, jsonb, jsonb), admin_update_tenant(uuid, jsonb) to authenticated;
