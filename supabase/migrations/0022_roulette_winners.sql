-- Plan 4 / tarea 1: ruleta y ganadores.
-- 1. roulette_draws: cada giro de la ruleta (resultado decidido en el servidor con pgcrypto).
-- 2. admin_roulette_spin: elige uniformemente un boleto pagado; inserta el giro y devuelve el resultado.
-- 3. admin_set_winner / admin_clear_winner: guardan o quitan el ganador de la rifa (nombre siempre enmascarado).
-- 4. public_roulette_draws (solo service_role): últimos giros para la página pública, sin datos personales.

create table roulette_draws (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  raffle_id uuid not null,
  number int not null check (number >= 0),
  sign smallint not null default 0 check (sign between 0 and 12),
  contact_id uuid,
  holder_masked text not null default '',
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint roulette_draws_raffle_tenant_fk foreign key (raffle_id, tenant_id)
    references raffles(id, tenant_id) on delete cascade,
  constraint roulette_draws_contact_tenant_fk foreign key (contact_id, tenant_id)
    references contacts(id, tenant_id) on delete cascade
);

create index roulette_draws_raffle_created_idx on roulette_draws(raffle_id, created_at desc);

alter table roulette_draws enable row level security;
create trigger set_updated_at before update on roulette_draws
  for each row execute function set_updated_at();
create policy roulette_draws_admin_select on roulette_draws for select to authenticated
  using (auth_role(tenant_id) in ('superadmin', 'admin'));
grant select on roulette_draws to authenticated;

-- Giro: índice aleatorio criptográfico (64 bits) módulo el conteo de boletos pagados.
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
  select * into v_ctx from panel_raffle_access(p_raffle_id, false);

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
  v_digits int;
  v_image text := nullif(btrim(coalesce(p_image, '')), '');
  v_contact uuid;
  v_name text;
  v_sold boolean := false;
  v_ticket text;
begin
  select * into v_ctx from panel_raffle_access(p_raffle_id, false);
  if p_number is null or p_number < 0 or p_sign is null or p_sign not between 0 and 12
     or p_source is null or p_source not in ('roulette', 'lottery', 'manual')
     or (v_image is not null and (v_image !~ '^https://' or length(v_image) > 2000)) then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;

  select digits into v_digits from raffles where id = p_raffle_id for update;
  v_ticket := lpad(p_number::text, v_digits, '0');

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
  select * into v_ctx from panel_raffle_access(p_raffle_id, false);
  update raffles set winner_ticket = null, winner_name = null, winner_image = null where id = p_raffle_id;
  insert into audit_log(tenant_id, user_id, action, entity, entity_id, data)
  values (v_ctx.o_tenant, auth.uid(), 'clear_winner', 'raffle', p_raffle_id::text, '{}'::jsonb);
end;
$$;

-- Últimos giros para la página pública: sin teléfono ni nombre completo.
create or replace function public_roulette_draws(p_raffle_id uuid, p_limit int default 20)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object('number', d.number, 'sign', d.sign,
                                               'holder_masked', d.holder_masked, 'created_at', d.created_at)
                            order by d.created_at desc), '[]'::jsonb)
  from (select * from roulette_draws
        where raffle_id = p_raffle_id
        order by created_at desc
        limit greatest(1, least(coalesce(p_limit, 20), 100))) d;
$$;

revoke execute on function admin_roulette_spin(uuid), admin_set_winner(uuid, int, int, text, text),
  admin_clear_winner(uuid), public_roulette_draws(uuid, int) from public, anon, authenticated, service_role;
grant execute on function admin_roulette_spin(uuid), admin_set_winner(uuid, int, int, text, text),
  admin_clear_winner(uuid) to authenticated;
grant execute on function public_roulette_draws(uuid, int) to service_role;
