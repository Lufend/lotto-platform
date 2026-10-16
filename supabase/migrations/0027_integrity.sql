-- Plan 5 · Task 2: integridad de comprobantes, imágenes y relaciones.
-- Las funciones copiadas son copias exactas de su última versión con solo los cambios indicados en su
-- comentario; firmas, security definer, search_path y grants sin cambios (se repiten al final).
--
-- 1. Comprobantes huérfanos: close_orphan_proofs (0021) también al RECHAZAR (admin_review_proof) y al
--    REASIGNAR (admin_reassign: contactos que tenían los boletos antes del cambio).
-- 2. FKs compuestas (x_id, tenant_id) para covers.raffle_id y members.seller_id con
--    `on delete set null (col)` (mismo patrón que 0015); sustituyen a las FKs de una columna.
-- 3. payment_proofs.reservation_id (nullable, FK compuesta, set null): attach_proof lo guarda cuando el
--    contacto tiene una sola reservación abierta (boletos reserved/in_review) en la rifa. La visibilidad del
--    vendedor (RLS payment_proofs_seller_select, admin_list_proofs, admin_dashboard.pending_proofs y el chequeo
--    de admin_review_proof) usa esa reservación exacta si existe; si es nula, la heurística anterior (alguna
--    reservación del vendedor para el mismo contacto y rifa).
-- 4. Imágenes (logo_url, covers.image_url, prize_images, ticket_prize_image, winner_image): las RPC de
--    escritura solo aceptan URLs públicas del bucket propio:
--    https://<host>/storage/v1/object/public/public-assets/<tenant_id>/<ruta>. En SQL se valida la ruta, no el
--    host (el host del proyecto no se conoce en SQL sin configuración por entorno); el host exacto
--    (NEXT_PUBLIC_SUPABASE_URL) lo valida Zod en el panel. Solo en escritura: sin CHECK ni reescritura de filas
--    existentes.
-- 5. orphan_public_images (solo service_role): objetos de public-assets/<tenant_id>/… (cliente existente) de
--    más de 24 h sin referencia en ninguna fila. Solo LISTA: el borrado lo hace lib/jobs/purge-orphan-images.ts
--    con la API de Storage (borrar filas de storage.objects por SQL no borra el archivo y Supabase lo bloquea
--    con storage.protect_delete). No se programa aquí (ver docs/DEPLOY.md).

-- 2. FKs compuestas -------------------------------------------------------------------------------
alter table covers
  add constraint covers_raffle_tenant_fk foreign key (raffle_id, tenant_id)
    references raffles(id, tenant_id) on delete set null (raffle_id),
  drop constraint covers_raffle_id_fkey;
alter table members
  add constraint members_seller_tenant_fk foreign key (seller_id, tenant_id)
    references sellers(id, tenant_id) on delete set null (seller_id),
  drop constraint members_seller_id_fkey;

-- 3. payment_proofs.reservation_id ------------------------------------------------------------------
alter table payment_proofs add column reservation_id uuid;
alter table payment_proofs
  add constraint payment_proofs_reservation_tenant_fk foreign key (reservation_id, tenant_id)
    references reservations(id, tenant_id) on delete set null (reservation_id);
create index if not exists payment_proofs_reservation_idx on payment_proofs(reservation_id)
  where reservation_id is not null;

drop policy payment_proofs_seller_select on payment_proofs;
-- payment_proofs_seller_select (0002) con un cambio: vínculo exacto por reservation_id si existe.
create policy payment_proofs_seller_select on payment_proofs for select to authenticated
  using (auth_role(tenant_id) = 'seller' and case when payment_proofs.reservation_id is not null
    then exists (select 1 from reservations r
                 where r.id = payment_proofs.reservation_id
                   and r.seller_id = auth_seller_id(payment_proofs.tenant_id))
    else exists (
    select 1 from reservations r
    where r.contact_id = payment_proofs.contact_id and r.raffle_id = payment_proofs.raffle_id
      and r.seller_id = auth_seller_id(payment_proofs.tenant_id)) end);

-- 4. Helpers de URL de imagen (sin EXECUTE para nadie) ----------------------------------------------

-- URL pública de un objeto de public-assets/<p_tenant>/…: https, host cualquiera, ruta sin '.'/'..' ni
-- consulta/fragmento, ≤ 1000.
create or replace function panel_asset_url_ok(p_url text, p_tenant uuid)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select coalesce(p_url is not null and p_tenant is not null and length(p_url) <= 1000
    and p_url ~ ('^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?/storage/v1/object/public/public-assets/'
                 || p_tenant::text || '/[A-Za-z0-9_-]+(/[A-Za-z0-9_.-]+)*$')
    and p_url !~ '/\.\.?(/|$)', false)
$$;

create or replace function panel_j_asset_url(v jsonb, p_tenant uuid, p_nullable boolean)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select case when v is null then false
              when jsonb_typeof(v) = 'null' then p_nullable
              when jsonb_typeof(v) <> 'string' then false
              else panel_asset_url_ok(v #>> '{}', p_tenant) end
$$;

create or replace function panel_j_asset_url_array(v jsonb, p_tenant uuid, p_count int)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select case when v is null or jsonb_typeof(v) <> 'array' then false
              when jsonb_array_length(v) > p_count then false
              else coalesce((select bool_and(panel_j_asset_url(e, p_tenant, false)) from jsonb_array_elements(v) e), true) end
$$;

revoke execute on function panel_asset_url_ok(text, uuid), panel_j_asset_url(jsonb, uuid, boolean),
  panel_j_asset_url_array(jsonb, uuid, int) from public, anon, authenticated, service_role;

-- admin_upsert_raffle: copia exacta de 0017_admin_config.sql; único cambio: prize_images y
-- ticket_prize_image con panel_j_asset_url(_array) del tenant.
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

-- admin_update_tenant: copia exacta de 0017_admin_config.sql; único cambio: logo_url con panel_j_asset_url.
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

-- admin_upsert_cover: copia exacta de 0017_admin_config.sql; único cambio: image_url con panel_j_asset_url.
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
      when v_key = 'image_url' then panel_j_asset_url(v_val, p_tenant_id, false)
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

-- admin_set_winner: copia exacta de 0024_superadmin.sql; único cambio: p_image con panel_asset_url_ok.
create or replace function admin_set_winner(p_raffle_id uuid, p_number int, p_sign int, p_source text,
                                            p_image text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_ctx record;
  v_r record;
  v_image text := nullif(btrim(coalesce(p_image, '')), '');
  v_contact uuid;
  v_name text;
  v_sold boolean := false;
  v_ticket text;
begin
  select * into v_ctx from panel_raffle_write_access(p_raffle_id, false);
  if p_number is null or p_number < 0 or p_sign is null or p_sign not between 0 and 12
     or p_source is null or p_source not in ('roulette', 'lottery', 'manual')
     or (v_image is not null and not panel_asset_url_ok(v_image, v_ctx.o_tenant)) then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  select digits, start_from, total_tickets, is_sign into v_r from raffles where id = p_raffle_id for update;
  if p_number < v_r.start_from or p_number > v_r.start_from + v_r.total_tickets - 1
     or (v_r.is_sign and p_sign not between 1 and 12)
     or (not v_r.is_sign and p_sign <> 0) then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  v_ticket := lpad(p_number::text, greatest(v_r.digits, length(p_number::text)), '0');

  select t.contact_id into v_contact
  from tickets t
  where t.raffle_id = p_raffle_id and t.sign = p_sign and t.number = p_number and t.status = 'paid';
  v_sold := found;

  if v_sold then
    select btrim(mask_name(c.name) || ' ' || mask_name(c.last_name)) into v_name
    from contacts c where c.id = v_contact and c.tenant_id = v_ctx.o_tenant;
    v_name := coalesce(nullif(v_name, ''), 'Cliente');
  else
    v_name := 'Número no vendido';
  end if;

  update raffles set winner_ticket = v_ticket, winner_name = v_name, winner_image = v_image
  where id = p_raffle_id;

  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_ctx.o_tenant, auth.uid(), 'set_winner', 'raffle', p_raffle_id::text,
          jsonb_build_object('number', p_number, 'sign', p_sign, 'source', p_source, 'sold', v_sold));

  return jsonb_build_object('sold', v_sold, 'winner_ticket', v_ticket, 'winner_name', v_name);
end;
$$;

-- admin_review_proof: copia exacta de 0024_superadmin.sql; cambios: al rechazar llama close_orphan_proofs
-- (otros pendientes del contacto sin boletos en revisión) y el chequeo del vendedor usa reservation_id si existe.
create or replace function admin_review_proof(p_proof_id uuid, p_approve boolean, p_reason text,
                                              p_items jsonb default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_p record;
  v_role text;
  v_seller uuid;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_signs smallint[];
  v_numbers int[];
  v_aff_s smallint[];
  v_aff_n int[];
  v_foreign boolean;
  v_paid int := 0;
  v_returned int := 0;
begin
  select * into v_p from payment_proofs where id = p_proof_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  v_role := auth_role(v_p.tenant_id);
  if v_role is null then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
  if v_role = 'seller' then
    v_seller := auth_seller_id(v_p.tenant_id);
    if v_seller is null or not (case when v_p.reservation_id is not null
      then exists (select 1 from reservations r where r.id = v_p.reservation_id and r.seller_id = v_seller)
      else exists (
      select 1 from reservations r
      where r.contact_id = v_p.contact_id and r.raffle_id = v_p.raffle_id and r.seller_id = v_seller) end) then
      raise exception using errcode = 'P0001', message = 'forbidden';
    end if;
  end if;
  perform panel_tenant_writable(v_p.tenant_id);

  if v_p.status <> 'pending' or p_approve is null then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  if not p_approve and (v_reason is null or length(v_reason) > 200) then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  if p_items is not null and jsonb_typeof(p_items) <> 'null' then
    if not p_approve then
      raise exception using errcode = 'P0001', message = 'invalid_input';
    end if;
    select * into v_signs, v_numbers from parse_ticket_items(p_items);
  end if;

  -- Boletos afectados, bloqueados en orden fijo.
  select array_agg(x.sign order by x.sign, x.number), array_agg(x.number order by x.sign, x.number),
         coalesce(bool_or(x.seller_id is distinct from v_seller), false)
  into v_aff_s, v_aff_n, v_foreign
  from (
    select t.sign, t.number, t.seller_id
    from tickets t
    where t.raffle_id = v_p.raffle_id and t.contact_id = v_p.contact_id and t.status = 'in_review'
      and (v_numbers is null
           or exists (select 1 from unnest(v_signs, v_numbers) i(s, n) where i.s = t.sign and i.n = t.number))
    order by t.sign, t.number
    for update of t
  ) x;
  if v_role = 'seller' and v_foreign then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;

  if p_approve then
    update tickets t set status = 'paid', paid_at = now()
    from unnest(coalesce(v_aff_s, '{}'), coalesce(v_aff_n, '{}')) i(s, n)
    where t.raffle_id = v_p.raffle_id and t.sign = i.s and t.number = i.n;
    get diagnostics v_paid = row_count;
    update payment_proofs set status = 'approved', reviewed_by = auth.uid(), reviewed_at = now()
    where id = p_proof_id;
    perform close_orphan_proofs(v_p.raffle_id, array[v_p.contact_id], auth.uid());
  else
    update tickets t set status = 'reserved'
    from unnest(coalesce(v_aff_s, '{}'), coalesce(v_aff_n, '{}')) i(s, n)
    where t.raffle_id = v_p.raffle_id and t.sign = i.s and t.number = i.n;
    get diagnostics v_returned = row_count;
    update reservations r
    set expires_at = null
    where r.id in (select t.reservation_id from tickets t
                   join unnest(coalesce(v_aff_s, '{}'), coalesce(v_aff_n, '{}')) i(s, n)
                     on t.sign = i.s and t.number = i.n
                   where t.raffle_id = v_p.raffle_id);
    update payment_proofs set status = 'rejected', reject_reason = v_reason, reviewed_by = auth.uid(),
                              reviewed_at = now()
    where id = p_proof_id;
    perform close_orphan_proofs(v_p.raffle_id, array[v_p.contact_id], auth.uid());
  end if;

  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_p.tenant_id, auth.uid(), 'review_proof', 'payment_proof', p_proof_id::text,
          jsonb_build_object('approve', p_approve, 'paid', v_paid, 'returned', v_returned,
                             'raffle_id', v_p.raffle_id,
                             'items', coalesce((select jsonb_agg(jsonb_build_object('number', n, 'sign', s))
                                                from unnest(v_aff_s, v_aff_n) u(s, n)), '[]'),
                             'reason', v_reason));
  perform notify_tickets_changed(v_p.raffle_id, v_aff_s, v_aff_n);
  return jsonb_build_object('paid', v_paid, 'returned', v_returned);
end;
$$;

-- admin_reassign: copia exacta de 0024_superadmin.sql; único cambio: cierra los comprobantes huérfanos de los
-- contactos que tenían los boletos antes de reasignarlos (v_prev).
create or replace function admin_reassign(p_raffle_id uuid, p_items jsonb, p_phone text, p_name text,
                                          p_last_name text, p_state text)
returns int
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_ctx record;
  v_signs smallint[];
  v_numbers int[];
  v_phone text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_name text := nullif(btrim(coalesce(p_name, '')), '');
  v_last_name text := nullif(btrim(coalesce(p_last_name, '')), '');
  v_state text := nullif(upper(btrim(coalesce(p_state, ''))), '');
  v_contact uuid;
  v_blocked boolean;
  v_count int;
  v_items jsonb;
  v_prev uuid[];
begin
  select * into v_ctx from panel_raffle_write_access(p_raffle_id, false);
  if length(v_phone) <> 10 or v_name is null or length(v_name) > 100
     or length(coalesce(v_last_name, '')) > 100 or length(coalesce(v_state, '')) > 100 then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  select * into v_signs, v_numbers from parse_ticket_items(p_items);
  perform panel_lock_items(p_raffle_id, v_signs, v_numbers, null);

  insert into contacts(tenant_id, phone, name, last_name, state)
  values (v_ctx.o_tenant, v_phone, v_name, v_last_name, v_state)
  on conflict (tenant_id, phone) do update
    set name = excluded.name, last_name = excluded.last_name, state = excluded.state
  returning id, blocked into v_contact, v_blocked;
  if v_blocked then
    raise exception using errcode = 'P0001', message = 'blocked';
  end if;

  select array_agg(distinct t.contact_id) into v_prev
  from tickets t join unnest(v_signs, v_numbers) i(s, n) on t.sign = i.s and t.number = i.n
  where t.raffle_id = p_raffle_id and t.contact_id is distinct from v_contact;

  with upd as (
    update tickets t set contact_id = v_contact
    from unnest(v_signs, v_numbers) i(s, n)
    where t.raffle_id = p_raffle_id and t.sign = i.s and t.number = i.n
    returning t.sign, t.number
  )
  select count(*), coalesce(jsonb_agg(jsonb_build_object('number', number, 'sign', sign)), '[]')
  into v_count, v_items
  from upd;
  perform close_orphan_proofs(p_raffle_id, v_prev, auth.uid());

  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_ctx.o_tenant, auth.uid(), 'reassign', 'raffle', p_raffle_id::text,
          jsonb_build_object('count', v_count, 'items', v_items, 'contact_id', v_contact));
  return v_count;
end;
$$;

-- attach_proof: copia exacta de 0026_public_limits.sql (sin proof:phone, lo consume proof_precheck); único
-- cambio: guarda reservation_id si el contacto tiene una sola reservación abierta en la rifa.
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
  v_res uuid[];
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

  select array_agg(distinct reservation_id) into v_res
  from tickets
  where raffle_id = p_raffle_id and contact_id = v_contact and status in ('reserved', 'in_review');

  insert into payment_proofs(tenant_id, raffle_id, contact_id, storage_path, status, reservation_id)
  values (p_tenant_id, p_raffle_id, v_contact, p_storage_path, 'pending',
          case when cardinality(v_res) = 1 then v_res[1] end)
  returning id into v_id;
  return v_id;
end;
$$;

-- admin_list_proofs: copia exacta de 0021_final_fixes.sql; único cambio: vendedor por reservation_id si existe.
create or replace function admin_list_proofs(p_tenant_id uuid, p_status text, p_offset int, p_limit int)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_role text;
  v_seller uuid;
  v_status text := nullif(p_status, '');
  v_offset int := coalesce(p_offset, 0);
  v_limit int := coalesce(p_limit, 50);
  v_out jsonb;
begin
  if p_tenant_id is null then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  v_role := auth_role(p_tenant_id);
  if v_role is null then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
  if v_role = 'seller' then
    v_seller := auth_seller_id(p_tenant_id);
    if v_seller is null then
      raise exception using errcode = 'P0001', message = 'forbidden';
    end if;
  end if;
  if (v_status is not null and v_status not in ('pending', 'approved', 'rejected', 'closed'))
     or v_offset < 0 or v_limit < 1 or v_limit > 200 then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  with f as (
    select pp.id, pp.raffle_id, r.code as raffle_code, pp.contact_id, c.phone, c.name, c.last_name,
           pp.storage_path, pp.status, pp.reject_reason, pp.created_at
    from payment_proofs pp
    join raffles r on r.id = pp.raffle_id
    join contacts c on c.id = pp.contact_id
    where pp.tenant_id = p_tenant_id
      and (v_status is null or pp.status = v_status)
      and (v_seller is null or case when pp.reservation_id is not null
        then exists (select 1 from reservations rv where rv.id = pp.reservation_id and rv.seller_id = v_seller)
        else exists (
        select 1 from reservations rv
        where rv.contact_id = pp.contact_id and rv.raffle_id = pp.raffle_id and rv.seller_id = v_seller) end)
  ), page as (
    select * from f order by created_at desc, id offset v_offset limit v_limit
  )
  select jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(to_jsonb(p) || jsonb_build_object(
               'tickets', coalesce((select jsonb_agg(jsonb_build_object('number', t.number, 'sign', t.sign,
                                                                        'status', t.status)
                                                     order by t.sign, t.number)
                                    from tickets t
                                    where t.raffle_id = p.raffle_id and t.contact_id = p.contact_id
                                      and (v_seller is null or t.seller_id = v_seller)), '[]'),
               'expected_total', (
                 select coalesce(sum(price_for(p.raffle_id, g.n)), 0)
                 from (select count(*)::int as n from tickets t
                       where t.raffle_id = p.raffle_id and t.contact_id = p.contact_id and t.status = 'in_review'
                         and (v_seller is null or t.seller_id = v_seller)
                       group by t.reservation_id) g))
             order by p.created_at desc, p.id)
      from page p), '[]'),
    'total', (select count(*) from f))
  into v_out;
  return v_out;
end;
$$;

-- admin_dashboard: copia exacta de 0016_admin_ops.sql; único cambio: pending_proofs del vendedor por
-- reservation_id si existe.
create or replace function admin_dashboard(p_raffle_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_ctx record;
  v_total int;
  v_taken int;
  v_out jsonb;
begin
  select * into v_ctx from panel_raffle_access(p_raffle_id, true);
  select total_tickets * case when is_sign then 12 else 1 end into v_total from raffles where id = p_raffle_id;
  select count(*) into v_taken from tickets where raffle_id = p_raffle_id;

  with tk as (
    select t.status, t.seller_id, t.reservation_id, r.source
    from tickets t join reservations r on r.id = t.reservation_id
    where t.raffle_id = p_raffle_id and (v_ctx.o_seller is null or t.seller_id = v_ctx.o_seller)
  ), per_res as (
    select count(*) filter (where status = 'paid')::int as paid_n,
           count(*) filter (where status <> 'paid')::int as unpaid_n
    from tk group by reservation_id
  )
  select jsonb_build_object(
    'total', v_total,
    'paid', (select count(*) from tk where status = 'paid'),
    'in_review', (select count(*) from tk where status = 'in_review'),
    'reserved', (select count(*) from tk where status = 'reserved'),
    'free', v_total - v_taken,
    'confirmed_amount', (select coalesce(sum(price_for(p_raffle_id, paid_n)), 0) from per_res),
    'pending_amount', (select coalesce(sum(price_for(p_raffle_id, unpaid_n)), 0) from per_res),
    'pending_proofs', (select count(*) from payment_proofs pp
                       where pp.raffle_id = p_raffle_id and pp.status = 'pending'
                         and (v_ctx.o_seller is null or case when pp.reservation_id is not null
                           then exists (select 1 from reservations r
                                        where r.id = pp.reservation_id and r.seller_id = v_ctx.o_seller)
                           else exists (
                           select 1 from reservations r
                           where r.contact_id = pp.contact_id and r.raffle_id = pp.raffle_id
                             and r.seller_id = v_ctx.o_seller) end)),
    'by_seller', (select coalesce(jsonb_agg(jsonb_build_object('seller_id', g.seller_id, 'name', g.name,
                                                                'reserved', g.reserved, 'paid', g.paid)
                                            order by g.name nulls last), '[]')
                  from (select tk.seller_id, s.name,
                               count(*) filter (where tk.status <> 'paid') as reserved,
                               count(*) filter (where tk.status = 'paid') as paid
                        from tk left join sellers s on s.id = tk.seller_id
                        group by tk.seller_id, s.name) g),
    'by_source', (select coalesce(jsonb_agg(jsonb_build_object('source', g.source, 'count', g.c)
                                            order by g.source nulls last), '[]')
                  from (select source, count(*) as c from tk group by source) g))
  into v_out;
  return v_out;
end;
$$;

-- 5. Imágenes huérfanas -----------------------------------------------------------------------------

-- Objetos de public-assets cuyo primer segmento es el id de un cliente existente (y p_tenant_id si se da),
-- creados hace más de 24 h y sin referencia: URL en tenants.logo_url, covers.image_url, raffles.prize_images,
-- raffles.ticket_prize_image o raffles.winner_image, ni mención '/public-assets/<name>' en raffles.prize_html o
-- tenants.privacy_notice_html. Orden por nombre; p_limit 1–10000 (null = 1000). Solo lista (ver encabezado).
create or replace function orphan_public_images(p_tenant_id uuid default null, p_limit int default 1000)
returns table(name text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with refs as (
    select substring(x.u from '/storage/v1/object/public/public-assets/([^?#]+)$') as ref
    from (select logo_url as u from tenants
          union all select image_url from covers
          union all select unnest(prize_images) from raffles
          union all select ticket_prize_image from raffles
          union all select winner_image from raffles) x
    where x.u is not null
  )
  select o.name
  from storage.objects o
  where o.bucket_id = 'public-assets'
    and o.name like '%/%'
    and coalesce(o.created_at, now()) < now() - interval '24 hours'
    and (p_tenant_id is null or split_part(o.name, '/', 1) = p_tenant_id::text)
    and exists (select 1 from tenants t where t.id::text = split_part(o.name, '/', 1))
    and not exists (select 1 from refs where refs.ref = o.name)
    and not exists (select 1 from raffles r
                    where r.prize_html is not null and position('/public-assets/' || o.name in r.prize_html) > 0)
    and not exists (select 1 from tenants t
                    where t.privacy_notice_html is not null
                      and position('/public-assets/' || o.name in t.privacy_notice_html) > 0)
  order by o.name
  limit greatest(1, least(coalesce(p_limit, 1000), 10000))
$$;

-- Privilegios ------------------------------------------------------------------------------------
revoke execute on function orphan_public_images(uuid, int) from public, anon, authenticated;
grant execute on function orphan_public_images(uuid, int) to service_role;

revoke execute on function attach_proof(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function attach_proof(uuid, uuid, text, text) to service_role;

revoke execute on function
  admin_upsert_raffle(uuid, jsonb, jsonb), admin_update_tenant(uuid, jsonb), admin_upsert_cover(uuid, jsonb),
  admin_set_winner(uuid, int, int, text, text), admin_review_proof(uuid, boolean, text, jsonb),
  admin_reassign(uuid, jsonb, text, text, text, text), admin_list_proofs(uuid, text, int, int), admin_dashboard(uuid)
  from public, anon;
grant execute on function
  admin_upsert_raffle(uuid, jsonb, jsonb), admin_update_tenant(uuid, jsonb), admin_upsert_cover(uuid, jsonb),
  admin_set_winner(uuid, int, int, text, text), admin_review_proof(uuid, boolean, text, jsonb),
  admin_reassign(uuid, jsonb, text, text, text, text), admin_list_proofs(uuid, text, int, int), admin_dashboard(uuid)
  to authenticated;
