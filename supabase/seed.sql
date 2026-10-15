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

-- Rifa grande D100K (100 000 boletos, 6 dígitos, muestra ocupados) con 20 000 boletos pagados
-- (números n*5, n = 1..20000) de un solo contacto. Inserción por conjuntos.
insert into raffles (tenant_id, code, name, title, total_tickets, digits, start_from,
                     draw_date, date_mode, is_active, is_ready_for_sale, opportunity_type,
                     reservation_minutes, currency, show_taken)
select id, 'D100K', 'D100K', 'Rifa demo 100K', 100000, 6, 1,
       now() + interval '30 days', 'DATE', true, true, 'direct', 720, 'MXN', true
from tenants where slug = 'demo';

insert into raffle_price_packages (tenant_id, raffle_id, qty, total)
select r.tenant_id, r.id, pk.qty, pk.total
from raffles r
join tenants t on t.id = r.tenant_id and t.slug = 'demo'
cross join (values
  (1, 59), (2, 118), (3, 177), (4, 236), (5, 295), (6, 354), (7, 413), (8, 472), (9, 531),
  (10, 590), (15, 885), (20, 1180), (25, 1475), (30, 1770), (40, 2360), (50, 2950), (100, 5900)
) as pk(qty, total)
where r.code = 'D100K';

insert into raffle_sellers (tenant_id, raffle_id, seller_id)
select r.tenant_id, r.id, s.id
from raffles r
join tenants t on t.id = r.tenant_id and t.slug = 'demo'
join sellers s on s.tenant_id = t.id
where r.code = 'D100K';

with t as (select id from tenants where slug = 'demo'),
c as (
  insert into contacts (tenant_id, phone, name, last_name, state)
  select id, '8990009999', 'Comprador', 'Demo', 'Tamaulipas' from t
  returning id, tenant_id
),
r as (
  select r.id, r.tenant_id from raffles r join t on t.id = r.tenant_id where r.code = 'D100K'
),
res as (
  insert into reservations (tenant_id, raffle_id, contact_id, idempotency_key, total)
  select r.tenant_id, r.id, c.id, gen_random_uuid(), 0 from r cross join c
  returning id, tenant_id, raffle_id, contact_id
)
insert into tickets (raffle_id, sign, number, tenant_id, reservation_id, contact_id, status, paid_at)
select res.raffle_id, 0, n * 5, res.tenant_id, res.id, res.contact_id, 'paid', now()
from res cross join generate_series(1, 20000) as n;

commit;
