-- Plan 4 Tarea 4: superadmin en la base.
-- 1. is_superadmin(): miembro con tenant_id nulo y rol 'superadmin' (mismo modelo que auth_role, 0002).
-- 2. Cliente suspendido: toda escritura admin_* de sus miembros (admin o vendedor) → P0001 'tenant_suspended';
--    las lecturas siguen funcionando y el superadmin de plataforma nunca se bloquea. El chequeo va después del
--    de rol (quien no es del cliente sigue viendo 'forbidden'):
--    - panel_tenant_admin (copia exacta de 0017 + el chequeo): solo la usan escrituras.
--    - panel_raffle_write_access (nuevo): panel_raffle_access + el chequeo. Las escrituras que usaban
--      panel_raffle_access se copian con ese único cambio; las lecturas (admin_dashboard, admin_list_tickets,
--      admin_export_tickets) siguen con panel_raffle_access.
--    - admin_review_proof (copia exacta de 0021 + el chequeo tras validar el rol).
-- 3. super_*: security definer, solo superadmin (is_superadmin() o 'forbidden'), escrituras auditadas.
--    Dominios normalizados con normalize_domain = normalizeDomainInput (lib/tenant.ts).

-- Helpers ------------------------------------------------------------------------------------------

create or replace function is_superadmin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from members where user_id = auth.uid() and tenant_id is null and role = 'superadmin'
  )
$$;

-- Interna. 'forbidden' si quien llama no es superadmin de plataforma.
create or replace function super_require()
returns void
language plpgsql
stable
set search_path = public, pg_temp
as $$
begin
  if not is_superadmin() then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;
end;
$$;

-- Interna. Escritura del panel sobre un cliente suspendido → 'tenant_suspended' (salvo superadmin).
create or replace function panel_tenant_writable(p_tenant uuid)
returns void
language plpgsql
stable
set search_path = public, pg_temp
as $$
begin
  if not is_superadmin() and exists (select 1 from tenants where id = p_tenant and status = 'suspended') then
    raise exception using errcode = 'P0001', message = 'tenant_suspended';
  end if;
end;
$$;

-- Interna. panel_raffle_access para escrituras: mismo resultado y errores + chequeo de suspensión.
create or replace function panel_raffle_write_access(p_raffle_id uuid, p_allow_seller boolean,
                                                     out o_tenant uuid, out o_role text, out o_seller uuid)
language plpgsql
stable
set search_path = public, pg_temp
as $$
begin
  select a.o_tenant, a.o_role, a.o_seller into o_tenant, o_role, o_seller
  from panel_raffle_access(p_raffle_id, p_allow_seller) a;
  perform panel_tenant_writable(o_tenant);
end;
$$;

-- Interna. Dominio capturado → forma guardada en tenant_domains, o null si no es un host válido.
-- Misma lógica que normalizeDomainInput (lib/tenant.ts): solo ASCII; minúsculas y sin espacios; sin esquema
-- ni ruta/consulta; luego normalizeHost (sin puerto, sin punto final, sin 'www.' inicial); etiquetas DNS
-- [a-z0-9-] (≤ 63, sin guion al borde), al menos dos, ≤ 253 en total.
create or replace function normalize_domain(p_input text)
returns text
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  h text := p_input;
begin
  if h is null or h ~ '[^\x01-\x7f]' then
    return null;
  end if;
  h := lower(regexp_replace(h, '^\s+|\s+$', '', 'g'));
  h := regexp_replace(h, '^[a-z][a-z0-9+.-]*://', '');
  h := regexp_replace(h, '[/?#].*$', '');
  h := regexp_replace(h, '^\s+|\s+$', '', 'g');
  h := regexp_replace(h, ':[0-9]+$', '');
  h := regexp_replace(h, '\.$', '');
  if left(h, 4) = 'www.' then
    h := substr(h, 5);
  end if;
  if length(h) > 253 or h !~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$' then
    return null;
  end if;
  return h;
end;
$$;

-- panel_tenant_admin: copia exacta de 0017 + chequeo de suspensión (solo la usan escrituras admin_*).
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
  perform panel_tenant_writable(p_tenant);
end;
$$;

-- super_* ------------------------------------------------------------------------------------------

-- Lista de clientes. p_q (≤ 100) busca en slug, nombre y dominios (sin comodines); p_status null/'' = todos.
-- p_offset ≥ 0 (null = 0), p_limit 1..100 (null = 20). tickets_reserved = apartados + en revisión.
create or replace function super_list_tenants(p_q text, p_status text, p_offset int, p_limit int)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_q text := nullif(btrim(coalesce(p_q, '')), '');
  v_status text := nullif(btrim(coalesce(p_status, '')), '');
  v_offset int := coalesce(p_offset, 0);
  v_limit int := coalesce(p_limit, 20);
  v_pat text;
  v_out jsonb;
begin
  perform super_require();
  if v_q is not null and length(v_q) > 100 then
    perform panel_invalid('q');
  end if;
  if v_status is not null and v_status not in ('active', 'suspended') then
    perform panel_invalid('status');
  end if;
  if v_offset < 0 then
    perform panel_invalid('offset');
  end if;
  if v_limit < 1 or v_limit > 100 then
    perform panel_invalid('limit');
  end if;
  v_pat := '%' || replace(replace(replace(lower(v_q), '\', '\\'), '%', '\%'), '_', '\_') || '%';

  with f as (
    select t.id, t.slug, t.name, t.status, t.created_at
    from tenants t
    where (v_status is null or t.status = v_status)
      and (v_q is null or lower(t.slug) like v_pat or lower(t.name) like v_pat
           or exists (select 1 from tenant_domains d where d.tenant_id = t.id and d.domain like v_pat))
  ), pg as (
    select * from f order by created_at desc, id limit v_limit offset v_offset
  )
  select jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pg.id, 'slug', pg.slug, 'name', pg.name, 'status', pg.status,
        'domains', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'domain', d.domain,
                                                                 'is_primary', d.is_primary, 'verified_at', d.verified_at)
                                              order by d.is_primary desc, d.domain), '[]')
                    from tenant_domains d where d.tenant_id = pg.id),
        'raffles', (select count(*) from raffles r where r.tenant_id = pg.id),
        'tickets_paid', (select count(*) from tickets k where k.tenant_id = pg.id and k.status = 'paid'),
        'tickets_reserved', (select count(*) from tickets k where k.tenant_id = pg.id and k.status <> 'paid'),
        'created_at', pg.created_at)
        order by pg.created_at desc, pg.id)
      from pg), '[]'),
    'total', (select count(*) from f))
  into v_out;
  return v_out;
end;
$$;

-- Alta de cliente: slug ^[a-z0-9-]{3,40}$ único, nombre 1..100, dominio normalizado único (primario, sin
-- verificar), color #RRGGBB o vacío. Settings/plantillas = defaults de la tabla. Todo o nada.
-- Errores: invalid_input DETAIL 'slug' / 'name' / 'domain' / 'brand_color'.
create or replace function super_create_tenant(p_slug text, p_name text, p_domain text, p_brand_color text)
returns uuid
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_slug text := btrim(coalesce(p_slug, ''));
  v_name text := btrim(coalesce(p_name, ''));
  v_domain text := normalize_domain(p_domain);
  v_color text := nullif(btrim(coalesce(p_brand_color, '')), '');
  v_constraint text;
  v_id uuid;
begin
  perform super_require();
  if v_slug !~ '^[a-z0-9-]{3,40}$' then
    perform panel_invalid('slug');
  end if;
  if length(v_name) < 1 or length(v_name) > 100 then
    perform panel_invalid('name');
  end if;
  if v_domain is null then
    perform panel_invalid('domain');
  end if;
  if v_color is not null and v_color !~ '^#[0-9A-Fa-f]{6}$' then
    perform panel_invalid('brand_color');
  end if;
  if exists (select 1 from tenants where slug = v_slug) then
    perform panel_invalid('slug');
  end if;
  if exists (select 1 from tenant_domains where domain = v_domain) then
    perform panel_invalid('domain');
  end if;

  begin
    insert into tenants(slug, name, brand_color) values (v_slug, v_name, v_color) returning id into v_id;
    insert into tenant_domains(tenant_id, domain, is_primary) values (v_id, v_domain, true);
  exception when unique_violation then
    -- Alta concurrente con el mismo slug/dominio: el subbloque deshace ambas filas.
    get stacked diagnostics v_constraint = constraint_name;
    perform panel_invalid(case when v_constraint like 'tenant_domains%' then 'domain' else 'slug' end);
  end;

  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_id, auth.uid(), 'super_create_tenant', 'tenant', v_id::text,
          jsonb_build_object('slug', v_slug, 'domain', v_domain));
  return v_id;
end;
$$;

-- Activa/suspende. Errores: not_found; invalid_input DETAIL 'status'.
create or replace function super_set_tenant_status(p_tenant_id uuid, p_status text)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_prev text;
begin
  perform super_require();
  if p_status is null or p_status not in ('active', 'suspended') then
    perform panel_invalid('status');
  end if;
  select status into v_prev from tenants where id = p_tenant_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  if v_prev = p_status then
    return;
  end if;
  update tenants set status = p_status where id = p_tenant_id;
  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (p_tenant_id, auth.uid(), 'super_set_tenant_status', 'tenant', p_tenant_id::text,
          jsonb_build_object('status', p_status, 'previous', v_prev));
end;
$$;

-- Las operaciones de dominios bloquean la fila del cliente (FOR UPDATE): se serializan por cliente y el
-- conteo "no el único" / el cambio de principal no compiten entre sí.

-- Agrega un dominio (primario solo si el cliente no tenía ninguno). Errores: not_found; invalid_input 'domain'.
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
    values (p_tenant_id, v_domain, not exists (select 1 from tenant_domains where tenant_id = p_tenant_id))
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

-- Quita un dominio. Nunca el único (invalid_input 'domain') ni el principal (invalid_input 'primary':
-- primero se marca otro como principal). Errores: not_found.
create or replace function super_remove_domain(p_domain_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant uuid;
  v_d record;
begin
  perform super_require();
  select tenant_id into v_tenant from tenant_domains where id = p_domain_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  perform 1 from tenants where id = v_tenant for update;
  select id, domain, is_primary into v_d from tenant_domains where id = p_domain_id and tenant_id = v_tenant;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  if (select count(*) from tenant_domains where tenant_id = v_tenant) <= 1 then
    perform panel_invalid('domain');
  end if;
  if v_d.is_primary then
    perform panel_invalid('primary');
  end if;
  delete from tenant_domains where id = p_domain_id;
  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_tenant, auth.uid(), 'super_remove_domain', 'tenant_domain', p_domain_id::text,
          jsonb_build_object('domain', v_d.domain));
end;
$$;

-- Marca el dominio como principal (y desmarca los demás del cliente). Errores: not_found.
create or replace function super_set_primary_domain(p_domain_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant uuid;
begin
  perform super_require();
  select tenant_id into v_tenant from tenant_domains where id = p_domain_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  perform 1 from tenants where id = v_tenant for update;
  if not exists (select 1 from tenant_domains where id = p_domain_id and tenant_id = v_tenant) then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  update tenant_domains set is_primary = (id = p_domain_id)
  where tenant_id = v_tenant and is_primary is distinct from (id = p_domain_id);
  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_tenant, auth.uid(), 'super_set_primary_domain', 'tenant_domain', p_domain_id::text, '{}'::jsonb);
end;
$$;

-- verified_at = now() (o se conserva si ya estaba verificado) / null. Errores: not_found; invalid_input 'verified'.
create or replace function super_mark_domain_verified(p_domain_id uuid, p_verified boolean)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant uuid;
begin
  perform super_require();
  if p_verified is null then
    perform panel_invalid('verified');
  end if;
  update tenant_domains
  set verified_at = case when p_verified then coalesce(verified_at, now()) end
  where id = p_domain_id
  returning tenant_id into v_tenant;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_tenant, auth.uid(), 'super_mark_domain_verified', 'tenant_domain', p_domain_id::text,
          jsonb_build_object('verified', p_verified));
end;
$$;

-- Métricas globales. money_confirmed = Σ por reservación de price_for(rifa, boletos pagados), como
-- confirmed_amount de admin_dashboard. tickets_reserved = apartados + en revisión.
create or replace function super_metrics()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform super_require();
  return jsonb_build_object(
    'tenants_active', (select count(*) from tenants where status = 'active'),
    'tenants_suspended', (select count(*) from tenants where status = 'suspended'),
    'raffles_active', (select count(*) from raffles where is_active),
    'tickets_paid', (select count(*) from tickets where status = 'paid'),
    'tickets_reserved', (select count(*) from tickets where status <> 'paid'),
    'proofs_pending', (select count(*) from payment_proofs where status = 'pending'),
    'money_confirmed', (select coalesce(sum(price_for(x.raffle_id, x.n)), 0)
                        from (select raffle_id, reservation_id, count(*)::int as n
                              from tickets where status = 'paid'
                              group by raffle_id, reservation_id) x));
end;
$$;

-- Membresía de alta (solo rol 'admin': un vendedor necesita seller_id y se da de alta desde el panel).
-- Toma el mismo candado que admin_remove_member (admins del cliente FOR UPDATE, orden fijo).
-- Errores: not_found (cliente); invalid_input DETAIL 'role' / 'user_id' (no existe o es superadmin) /
-- 'member' (ya tiene membresía en el cliente).
create or replace function super_add_member(p_tenant_id uuid, p_user_id uuid, p_role text)
returns uuid
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  perform super_require();
  if p_role is null or p_role <> 'admin' then
    perform panel_invalid('role');
  end if;
  if not exists (select 1 from tenants where id = p_tenant_id) then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  if p_user_id is null or not exists (select 1 from auth.users where id = p_user_id)
     or exists (select 1 from members where user_id = p_user_id and tenant_id is null) then
    perform panel_invalid('user_id');
  end if;

  perform 1 from members where tenant_id = p_tenant_id and role = 'admin' order by id for update;
  if exists (select 1 from members where user_id = p_user_id and tenant_id = p_tenant_id) then
    perform panel_invalid('member');
  end if;
  begin
    insert into members(user_id, tenant_id, role) values (p_user_id, p_tenant_id, p_role) returning id into v_id;
  exception when unique_violation then
    perform panel_invalid('member');
  end;
  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (p_tenant_id, auth.uid(), 'super_add_member', 'member', v_id::text, jsonb_build_object('role', p_role));
  return v_id;
end;
$$;

-- Escrituras admin_* que usaban panel_raffle_access: copias exactas con ese único cambio -------------
-- (panel_raffle_access → panel_raffle_write_access). admin_review_proof: + panel_tenant_writable.

-- admin_mark_paid: copia exacta de 0021_final_fixes.sql
create or replace function admin_mark_paid(p_raffle_id uuid, p_items jsonb)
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
  v_count int;
  v_ch_s smallint[];
  v_ch_n int[];
  v_items jsonb;
  v_contacts uuid[];
begin
  select * into v_ctx from panel_raffle_write_access(p_raffle_id, true);
  select * into v_signs, v_numbers from parse_ticket_items(p_items);
  perform panel_lock_items(p_raffle_id, v_signs, v_numbers, v_ctx.o_seller);

  with upd as (
    update tickets t set status = 'paid', paid_at = now()
    from unnest(v_signs, v_numbers) i(s, n)
    where t.raffle_id = p_raffle_id and t.sign = i.s and t.number = i.n and t.status in ('reserved', 'in_review')
    returning t.sign, t.number, t.contact_id
  )
  select count(*), array_agg(sign), array_agg(number),
         coalesce(jsonb_agg(jsonb_build_object('number', number, 'sign', sign)), '[]'),
         array_agg(distinct contact_id)
  into v_count, v_ch_s, v_ch_n, v_items, v_contacts
  from upd;
  perform close_orphan_proofs(p_raffle_id, v_contacts, auth.uid());

  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_ctx.o_tenant, auth.uid(), 'mark_paid', 'raffle', p_raffle_id::text,
          jsonb_build_object('count', v_count, 'items', v_items));
  perform notify_tickets_changed(p_raffle_id, v_ch_s, v_ch_n);
  return v_count;
end;
$$;

-- admin_release: copia exacta de 0021_final_fixes.sql
create or replace function admin_release(p_raffle_id uuid, p_items jsonb, p_reason text)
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
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_count int;
  v_ch_s smallint[];
  v_ch_n int[];
  v_items jsonb;
  v_contacts uuid[];
begin
  select * into v_ctx from panel_raffle_write_access(p_raffle_id, false);
  if v_reason is null or length(v_reason) > 200 then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  select * into v_signs, v_numbers from parse_ticket_items(p_items);
  perform panel_lock_items(p_raffle_id, v_signs, v_numbers, null);

  if exists (select 1 from tickets t join unnest(v_signs, v_numbers) i(s, n) on t.sign = i.s and t.number = i.n
             where t.raffle_id = p_raffle_id and t.status = 'paid') then
    raise exception using errcode = 'P0001', message = 'ticket_paid';
  end if;

  with del as (
    delete from tickets t
    using unnest(v_signs, v_numbers) i(s, n)
    where t.raffle_id = p_raffle_id and t.sign = i.s and t.number = i.n
    returning t.*
  ), ins as (
    insert into released_tickets(raffle_id, sign, number, tenant_id, reservation_id, contact_id, seller_id,
                                 status, extra_numbers, admin_comment, paid_at, released_at, released_by, reason)
    select raffle_id, sign, number, tenant_id, reservation_id, contact_id, seller_id,
           status, extra_numbers, admin_comment, paid_at, now(), auth.uid(), v_reason
    from del
    returning sign, number, contact_id
  )
  select count(*), array_agg(sign), array_agg(number),
         coalesce(jsonb_agg(jsonb_build_object('number', number, 'sign', sign)), '[]'),
         array_agg(distinct contact_id)
  into v_count, v_ch_s, v_ch_n, v_items, v_contacts
  from ins;
  perform close_orphan_proofs(p_raffle_id, v_contacts, auth.uid());

  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_ctx.o_tenant, auth.uid(), 'release', 'raffle', p_raffle_id::text,
          jsonb_build_object('count', v_count, 'items', v_items, 'reason', v_reason));
  perform notify_tickets_changed(p_raffle_id, v_ch_s, v_ch_n);
  return v_count;
end;
$$;

-- admin_reassign: copia exacta de 0016_admin_ops.sql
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

  with upd as (
    update tickets t set contact_id = v_contact
    from unnest(v_signs, v_numbers) i(s, n)
    where t.raffle_id = p_raffle_id and t.sign = i.s and t.number = i.n
    returning t.sign, t.number
  )
  select count(*), coalesce(jsonb_agg(jsonb_build_object('number', number, 'sign', sign)), '[]')
  into v_count, v_items
  from upd;

  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_ctx.o_tenant, auth.uid(), 'reassign', 'raffle', p_raffle_id::text,
          jsonb_build_object('count', v_count, 'items', v_items, 'contact_id', v_contact));
  return v_count;
end;
$$;

-- admin_comment: copia exacta de 0016_admin_ops.sql
create or replace function admin_comment(p_raffle_id uuid, p_items jsonb, p_comment text)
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
  v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
  v_count int;
  v_items jsonb;
begin
  select * into v_ctx from panel_raffle_write_access(p_raffle_id, true);
  if length(coalesce(v_comment, '')) > 500 then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  select * into v_signs, v_numbers from parse_ticket_items(p_items);
  perform panel_lock_items(p_raffle_id, v_signs, v_numbers, v_ctx.o_seller);

  with upd as (
    update tickets t set admin_comment = v_comment
    from unnest(v_signs, v_numbers) i(s, n)
    where t.raffle_id = p_raffle_id and t.sign = i.s and t.number = i.n
    returning t.sign, t.number
  )
  select count(*), coalesce(jsonb_agg(jsonb_build_object('number', number, 'sign', sign)), '[]')
  into v_count, v_items
  from upd;

  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_ctx.o_tenant, auth.uid(), 'comment', 'raffle', p_raffle_id::text,
          jsonb_build_object('count', v_count, 'items', v_items, 'cleared', v_comment is null));
  return v_count;
end;
$$;

-- admin_manual_reserve: copia exacta de 0018_panel_no_replace.sql
create or replace function admin_manual_reserve(p_payload jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_raffle uuid;
  v_payload_tenant uuid;
  v_ctx record;
  v_res jsonb;
begin
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  begin
    v_raffle := (p_payload->>'raffle_id')::uuid;
    v_payload_tenant := (p_payload->>'tenant_id')::uuid;
  exception when others then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end;
  if v_raffle is null then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  select * into v_ctx from panel_raffle_write_access(v_raffle, true);
  if v_payload_tenant is not null and v_payload_tenant <> v_ctx.o_tenant then
    raise exception using errcode = 'P0001', message = 'forbidden';
  end if;

  v_res := reserve_tickets_internal(p_payload || jsonb_build_object('tenant_id', v_ctx.o_tenant, 'no_replace', true),
                                    null, false, v_ctx.o_seller);

  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_ctx.o_tenant, auth.uid(), 'manual_reserve', 'raffle', v_raffle::text,
          jsonb_build_object('reservation_id', v_res->'reservation_id',
                             'ok', jsonb_array_length(coalesce(v_res->'ok', '[]')),
                             'replaced', jsonb_array_length(coalesce(v_res->'replaced', '[]')),
                             'rejected', jsonb_array_length(coalesce(v_res->'rejected', '[]'))));
  return v_res;
end;
$$;

-- admin_roulette_spin: copia exacta de 0022_roulette_winners.sql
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
    raise exception using errcode = 'P0001', message = 'no_paid_tickets';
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

-- admin_set_winner: copia exacta de 0023_roulette_fixes.sql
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
     or (v_image is not null and (v_image !~ '^https://' or length(v_image) > 2000)) then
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

-- admin_clear_winner: copia exacta de 0022_roulette_winners.sql
create or replace function admin_clear_winner(p_raffle_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_ctx record;
begin
  select * into v_ctx from panel_raffle_write_access(p_raffle_id, false);
  update raffles set winner_ticket = null, winner_name = null, winner_image = null where id = p_raffle_id;
  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_ctx.o_tenant, auth.uid(), 'clear_winner', 'raffle', p_raffle_id::text, '{}'::jsonb);
end;
$$;

-- admin_set_raffle_sellers: copia exacta de 0017_admin_config.sql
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
  select * into v_ctx from panel_raffle_write_access(p_raffle_id, false);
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

-- admin_review_proof: copia exacta de 0021_final_fixes.sql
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
    if v_seller is null or not exists (
      select 1 from reservations r
      where r.contact_id = v_p.contact_id and r.raffle_id = v_p.raffle_id and r.seller_id = v_seller) then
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

-- Privilegios ------------------------------------------------------------------------------------
revoke execute on function
  super_require(), panel_tenant_writable(uuid), panel_raffle_write_access(uuid, boolean), normalize_domain(text)
  from public, anon, authenticated;

revoke execute on function
  is_superadmin(), super_list_tenants(text, text, int, int), super_create_tenant(text, text, text, text),
  super_set_tenant_status(uuid, text), super_add_domain(uuid, text), super_remove_domain(uuid),
  super_set_primary_domain(uuid), super_mark_domain_verified(uuid, boolean), super_metrics(),
  super_add_member(uuid, uuid, text)
  from public, anon;
grant execute on function
  is_superadmin(), super_list_tenants(text, text, int, int), super_create_tenant(text, text, text, text),
  super_set_tenant_status(uuid, text), super_add_domain(uuid, text), super_remove_domain(uuid),
  super_set_primary_domain(uuid), super_mark_domain_verified(uuid, boolean), super_metrics(),
  super_add_member(uuid, uuid, text)
  to authenticated;
