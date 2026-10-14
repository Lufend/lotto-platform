-- Esquema principal (spec §3.1). RLS, grants, vistas y funciones: tareas 9+.

create or replace function set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end $$;

create table tenants (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  status text not null default 'active' check (status in ('active','suspended')),
  name text not null,
  logo_url text,
  brand_color text,
  invert_color boolean not null default false,
  phone_country_code text not null default '52',
  primary_phone text,
  facebook_id text,
  instagram_id text,
  whatsapp_channel_url text,
  payment_warning_text text,
  faq jsonb not null default '[]',
  privacy_notice_html text,
  allowed_states text[] not null default '{}',
  settings jsonb not null default '{}',
  templates jsonb not null default '{}',
  marketing jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table tenant_domains (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  domain text not null unique,
  is_primary boolean not null default false,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on tenant_domains(tenant_id);

create table sellers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name text not null,
  phone text not null,
  in_rotation boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on sellers(tenant_id);

-- tenant_id nulo = superadmin, por eso no puede ser parte de la PK.
create table members (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  tenant_id uuid references tenants(id) on delete cascade,
  role text not null check (role in ('superadmin','admin','seller')),
  seller_id uuid references sellers(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((role = 'superadmin') = (tenant_id is null))
);
create unique index members_user_tenant_uq
  on members(user_id, coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'));
create index on members(tenant_id);

create table raffles (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  code text not null,
  name text not null,
  title text not null,
  total_tickets int not null check (total_tickets between 1 and 1000000),
  digits int not null check (digits >= 1),
  start_from int not null default 1 check (start_from >= 0),
  draw_date timestamptz,
  date_mode text not null default 'DATE' check (date_mode in ('DATE','SOLD_OUT')),
  is_active boolean not null default true,
  is_ready_for_sale boolean not null default false,
  opportunity_type text not null default 'direct' check (opportunity_type in ('direct','inverse','mixed')),
  opportunity_offsets int[] not null default '{}',
  is_sign boolean not null default false,
  is_free boolean not null default false,
  free_redirect_whatsapp boolean not null default false,
  reservation_minutes int check (reservation_minutes is null or reservation_minutes > 0),
  show_taken boolean not null default true,
  max_per_reservation int not null default 500 check (max_per_reservation > 0),
  prize_images text[] not null default '{}',
  ticket_prize_image text,
  prize_html text,
  reserved_ticket_message text,
  extra_message text,
  reminder_1 text,
  reminder_2 text,
  winner_name text,
  winner_ticket text,
  winner_image text,
  currency text not null default 'MXN',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (digits >= length((start_from + total_tickets - 1)::text))
);
create unique index raffles_tenant_code_uq on raffles(tenant_id, lower(code));

create table raffle_price_packages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  raffle_id uuid not null references raffles(id) on delete cascade,
  qty int not null check (qty > 0),
  total numeric(12,2) not null check (total >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (raffle_id, qty)
);
create index on raffle_price_packages(tenant_id);

create table raffle_sellers (
  tenant_id uuid not null references tenants(id) on delete cascade,
  raffle_id uuid not null references raffles(id) on delete cascade,
  seller_id uuid not null references sellers(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (raffle_id, seller_id)
);
create index on raffle_sellers(tenant_id);
create index on raffle_sellers(seller_id);

create table covers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  image_url text not null,
  raffle_id uuid references raffles(id) on delete set null,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on covers(tenant_id);

create table payment_accounts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  type text not null check (type in ('card','oxxo','transfer','usa')),
  bank text,
  number text,
  holder_name text,
  clabe text,
  account text,
  address text,
  note text,
  sort_order int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on payment_accounts(tenant_id);

create table contacts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  phone text not null,
  name text,
  last_name text,
  state text,
  blocked boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, phone)
);

create table reservations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  raffle_id uuid not null references raffles(id) on delete cascade,
  contact_id uuid not null references contacts(id) on delete cascade,
  seller_id uuid references sellers(id) on delete set null,
  folio text,
  source text check (source is null or source in ('t','f','n','v')),
  sign int check (sign is null or sign between 1 and 12),
  idempotency_key uuid not null unique,
  result jsonb, -- respuesta guardada para idempotencia
  total numeric(12,2) not null default 0,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on reservations(tenant_id, raffle_id);
create index on reservations(contact_id);
create index on reservations(expires_at) where expires_at is not null;

create table tickets (
  raffle_id uuid not null references raffles(id) on delete cascade,
  sign smallint not null default 0 check (sign between 0 and 12),
  number int not null check (number >= 0),
  tenant_id uuid not null references tenants(id) on delete cascade,
  reservation_id uuid not null references reservations(id) on delete cascade,
  contact_id uuid not null references contacts(id) on delete cascade,
  seller_id uuid references sellers(id) on delete set null,
  status text not null check (status in ('reserved','in_review','paid')),
  extra_numbers int[] not null default '{}',
  admin_comment text,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (raffle_id, sign, number)
);
create index on tickets(tenant_id, contact_id);
create index on tickets(raffle_id, status);
create index on tickets(seller_id);
create index on tickets(reservation_id);

create table released_tickets (
  id uuid primary key default gen_random_uuid(),
  raffle_id uuid not null,
  sign smallint not null default 0,
  number int not null,
  tenant_id uuid not null references tenants(id) on delete cascade,
  reservation_id uuid,
  contact_id uuid,
  seller_id uuid,
  status text not null check (status in ('reserved','in_review','paid')),
  extra_numbers int[] not null default '{}',
  admin_comment text,
  paid_at timestamptz,
  released_at timestamptz not null default now(),
  released_by uuid, -- null = liberación automática
  reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on released_tickets(tenant_id, raffle_id);

create table payment_proofs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  raffle_id uuid not null references raffles(id) on delete cascade,
  contact_id uuid not null references contacts(id) on delete cascade,
  storage_path text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  reject_reason text,
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on payment_proofs(tenant_id, raffle_id, status);

create table audit_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  user_id uuid,
  action text not null,
  entity text,
  entity_id text,
  data jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on audit_log(tenant_id, created_at desc);

-- Global (sin tenant): limitador de tasa por clave.
create table rate_limits (
  key text not null,
  window_start timestamptz not null,
  count int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (key, window_start)
);

-- updated_at en todas las tablas + RLS activo (las políticas llegan en la tarea 9).
do $$
declare t text;
begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind = 'r'
  loop
    execute format('create trigger set_updated_at before update on %I
                    for each row execute function set_updated_at()', t);
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;
