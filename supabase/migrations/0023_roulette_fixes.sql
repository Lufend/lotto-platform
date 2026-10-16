-- Correcciones de 0022 (inmutable).
-- 1. roulette_draws.contact_id: al borrar un contacto el historial se conserva (holder_masked ya guardado).
-- 2. admin_set_winner (copia de 0022): valida número y signo contra la forma de la rifa
--    (start_from..start_from+total_tickets-1; signo 1-12 si is_sign, 0 si no) y el formato nunca trunca.

alter table roulette_draws drop constraint roulette_draws_contact_tenant_fk;
alter table roulette_draws add constraint roulette_draws_contact_tenant_fk
  foreign key (contact_id, tenant_id) references contacts(id, tenant_id) on delete set null (contact_id);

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
  select * into v_ctx from panel_raffle_access(p_raffle_id, false);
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

revoke execute on function admin_set_winner(uuid, int, int, text, text) from public, anon, authenticated, service_role;
grant execute on function admin_set_winner(uuid, int, int, text, text) to authenticated;
