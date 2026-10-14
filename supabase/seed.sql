-- Seed del sitio demo (spec §10). Idempotente: borra y recrea SOLO el cliente `demo`
-- (por slug; sus dominios, rifas, etc. caen por `on delete cascade`). Nunca borra otros datos:
-- si otro cliente ya tuviera `demo.localhost`, el insert falla en vez de quitárselo.
-- Aplicar con `npm run db:seed` (scripts/apply-seed.ts, lee SUPABASE_DB_URL de .env.test).

begin;

delete from tenants where slug = 'demo';

with t as (
  insert into tenants (slug, name, brand_color, invert_color, phone_country_code, primary_phone)
  values ('demo', 'Demo', '#CB3C35', false, '52', '8990000001')
  returning id
),
d as (
  insert into tenant_domains (tenant_id, domain, is_primary, verified_at)
  select id, 'demo.localhost', true, now() from t
),
r as (
  insert into raffles (tenant_id, code, name, title, total_tickets, digits, start_from,
                       draw_date, date_mode, is_active, is_ready_for_sale, opportunity_type,
                       reservation_minutes, currency)
  select id, 'D001', 'D001', 'Rifa demo', 60000, 5, 1,
         now() + interval '30 days', 'DATE', true, true, 'direct', 720, 'MXN'
  from t
  returning id, tenant_id
),
p as (
  -- Paquetes estilo S245: $59 por boleto.
  insert into raffle_price_packages (tenant_id, raffle_id, qty, total)
  select r.tenant_id, r.id, pk.qty, pk.total
  from r cross join (values
    (1, 59), (2, 118), (3, 177), (4, 236), (5, 295), (6, 354), (7, 413), (8, 472), (9, 531),
    (10, 590), (15, 885), (20, 1180), (25, 1475), (30, 1770), (40, 2360), (50, 2950), (100, 5900)
  ) as pk(qty, total)
),
s as (
  insert into sellers (tenant_id, name, phone, in_rotation, sort_order)
  select t.id, v.name, v.phone, true, v.sort_order
  from t cross join (values
    ('Vendedor 1', '8990000001', 1),
    ('Vendedor 2', '8990000002', 2),
    ('Vendedor 3', '8990000003', 3)
  ) as v(name, phone, sort_order)
  returning id, tenant_id
),
rs as (
  insert into raffle_sellers (tenant_id, raffle_id, seller_id)
  select s.tenant_id, r.id, s.id from s cross join r
)
insert into payment_accounts (tenant_id, type, bank, number, holder_name, clabe, note, sort_order)
select t.id, a.type, a.bank, a.number, a.holder_name, a.clabe, a.note, a.sort_order
from t cross join (values
  ('card', 'BBVA', '4152 0000 0000 0001', 'Demo Rifas', null, 'Depósito en OXXO o transferencia', 1),
  ('transfer', 'Banorte', null, 'Demo Rifas', '072000000000000001', 'Envía tu comprobante por WhatsApp', 2)
) as a(type, bank, number, holder_name, clabe, note, sort_order);

commit;
