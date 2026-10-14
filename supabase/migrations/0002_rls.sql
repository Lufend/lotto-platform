-- Tarea 9: grants cerrados, funciones de rol, políticas RLS y vistas públicas.

-- 1. Cerrar los grants por defecto de Supabase (tablas y funciones nuevas nacen cerradas).
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- 2. Funciones de rol (security definer: leen members sin recursión de RLS).
create or replace function auth_role(p_tenant uuid) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (select 'superadmin' from members where user_id = auth.uid() and tenant_id is null and role = 'superadmin' limit 1),
    (select role from members where user_id = auth.uid() and tenant_id = p_tenant limit 1)
  )
$$;

create or replace function auth_seller_id(p_tenant uuid) returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select seller_id from members
  where user_id = auth.uid() and tenant_id = p_tenant and role = 'seller' limit 1
$$;

revoke execute on function auth_role(uuid), auth_seller_id(uuid) from public, anon;
grant execute on function auth_role(uuid), auth_seller_id(uuid) to authenticated;

-- 3. Panel: authenticated solo lee; las escrituras irán por RPC.
grant select on all tables in schema public to authenticated;
revoke select on rate_limits from authenticated; -- tabla interna, sin políticas

-- 4. Políticas. Admin/superadmin: filas de su tenant.
do $$
declare t text;
begin
  foreach t in array array[
    'tenant_domains','sellers','raffles','raffle_price_packages','raffle_sellers','covers',
    'payment_accounts','contacts','reservations','tickets','released_tickets','payment_proofs','audit_log'
  ] loop
    execute format($f$create policy %I on %I for select to authenticated
      using (auth_role(tenant_id) in ('superadmin','admin'))$f$, t || '_admin_select', t);
  end loop;
end $$;

create policy tenants_admin_select on tenants for select to authenticated
  using (auth_role(id) in ('superadmin','admin'));

-- members: cada usuario ve las suyas; admin las de su tenant; superadmin todas.
create policy members_select on members for select to authenticated
  using (user_id = auth.uid() or auth_role(tenant_id) in ('superadmin','admin'));

-- Vendedor: tablas de trabajo de su tenant.
create policy sellers_seller_select on sellers for select to authenticated using (auth_role(tenant_id) = 'seller');
create policy raffles_seller_select on raffles for select to authenticated using (auth_role(tenant_id) = 'seller');
create policy price_packages_seller_select on raffle_price_packages for select to authenticated using (auth_role(tenant_id) = 'seller');
create policy raffle_sellers_seller_select on raffle_sellers for select to authenticated using (auth_role(tenant_id) = 'seller');
create policy payment_accounts_seller_select on payment_accounts for select to authenticated using (auth_role(tenant_id) = 'seller');
create policy covers_seller_select on covers for select to authenticated using (auth_role(tenant_id) = 'seller');

-- Vendedor: solo filas propias.
create policy tickets_seller_select on tickets for select to authenticated
  using (auth_role(tenant_id) = 'seller' and seller_id = auth_seller_id(tenant_id));
create policy reservations_seller_select on reservations for select to authenticated
  using (auth_role(tenant_id) = 'seller' and seller_id = auth_seller_id(tenant_id));
-- payment_proofs no tiene seller_id: se vincula por la reserva del mismo contacto y rifa.
create policy payment_proofs_seller_select on payment_proofs for select to authenticated
  using (auth_role(tenant_id) = 'seller' and exists (
    select 1 from reservations r
    where r.contact_id = payment_proofs.contact_id and r.raffle_id = payment_proofs.raffle_id
      and r.seller_id = auth_seller_id(payment_proofs.tenant_id)));
create policy contacts_seller_select on contacts for select to authenticated
  using (auth_role(tenant_id) = 'seller' and (
    exists (select 1 from tickets k where k.contact_id = contacts.id and k.seller_id = auth_seller_id(contacts.tenant_id))
    or exists (select 1 from reservations r where r.contact_id = contacts.id and r.seller_id = auth_seller_id(contacts.tenant_id))));

-- 5. Vistas públicas (dueño postgres, bypass de RLS a propósito; filtran explícitamente).
create view public_tenant with (security_invoker = false) as
  select id, slug, name, logo_url, brand_color, invert_color, phone_country_code, primary_phone,
         facebook_id, instagram_id, whatsapp_channel_url, payment_warning_text, faq,
         privacy_notice_html, allowed_states
  from tenants where status = 'active';

create view public_raffles with (security_invoker = false) as
  select r.id, r.tenant_id, r.code, r.name, r.title, r.total_tickets, r.digits, r.start_from,
         r.draw_date, r.date_mode, r.is_active, r.opportunity_type, r.opportunity_offsets,
         r.is_sign, r.is_free, r.free_redirect_whatsapp, r.show_taken, r.max_per_reservation,
         r.prize_images, r.ticket_prize_image, r.prize_html, r.winner_name, r.winner_ticket,
         r.winner_image, r.currency
  from raffles r join tenants t on t.id = r.tenant_id
  where r.is_ready_for_sale and t.status = 'active';

create view public_price_packages with (security_invoker = false) as
  select p.id, p.tenant_id, p.raffle_id, p.qty, p.total
  from raffle_price_packages p
  join raffles r on r.id = p.raffle_id join tenants t on t.id = p.tenant_id
  where r.is_ready_for_sale and t.status = 'active';

create view public_payment_accounts with (security_invoker = false) as
  select a.id, a.tenant_id, a.type, a.bank, a.number, a.holder_name, a.clabe, a.account,
         a.address, a.note, a.sort_order
  from payment_accounts a join tenants t on t.id = a.tenant_id
  where a.active and t.status = 'active';

create view public_covers with (security_invoker = false) as
  select c.id, c.tenant_id, c.image_url, c.raffle_id, c.sort_order
  from covers c join tenants t on t.id = c.tenant_id
  where t.status = 'active';

grant select on public_tenant, public_raffles, public_price_packages, public_payment_accounts, public_covers
  to anon, authenticated;
