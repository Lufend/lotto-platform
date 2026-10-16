-- Plan 4 Tarea 6: detalle de cliente para el superadmin.
-- super_get_tenant(p_tenant_id): datos del cliente, dominios, métricas propias y miembros (admin/vendedor,
-- con su correo y estado de cuenta). Solo superadmin (super_require → 'forbidden'); solo lectura.
-- Métricas con las mismas reglas que super_metrics (0024), limitadas al cliente.
-- Estado de la cuenta del miembro = memberStatus (lib/admin/config-lists.ts): 'invited' si nunca confirmó
-- el correo ni entró; si no, 'active'.

create or replace function super_get_tenant(p_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_t record;
begin
  perform super_require();
  select id, slug, name, status, brand_color, created_at into v_t from tenants where id = p_tenant_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;

  return jsonb_build_object(
    'id', v_t.id, 'slug', v_t.slug, 'name', v_t.name, 'status', v_t.status,
    'brand_color', v_t.brand_color, 'created_at', v_t.created_at,
    'domains', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'domain', d.domain,
                                                             'is_primary', d.is_primary, 'verified_at', d.verified_at)
                                          order by d.is_primary desc, d.domain), '[]')
                from tenant_domains d where d.tenant_id = v_t.id),
    'metrics', jsonb_build_object(
      'raffles', (select count(*) from raffles r where r.tenant_id = v_t.id),
      'raffles_active', (select count(*) from raffles r where r.tenant_id = v_t.id and r.is_active),
      'tickets_paid', (select count(*) from tickets k where k.tenant_id = v_t.id and k.status = 'paid'),
      'tickets_reserved', (select count(*) from tickets k where k.tenant_id = v_t.id and k.status <> 'paid'),
      'proofs_pending', (select count(*) from payment_proofs p where p.tenant_id = v_t.id and p.status = 'pending'),
      'money_confirmed', (select coalesce(sum(price_for(x.raffle_id, x.n)), 0)
                          from (select raffle_id, reservation_id, count(*)::int as n
                                from tickets where tenant_id = v_t.id and status = 'paid'
                                group by raffle_id, reservation_id) x)),
    'members', (select coalesce(jsonb_agg(jsonb_build_object(
                    'id', m.id, 'user_id', m.user_id, 'role', m.role, 'email', u.email,
                    'seller_name', s.name,
                    'status', case when u.email_confirmed_at is null and u.last_sign_in_at is null
                                   then 'invited' else 'active' end,
                    'created_at', m.created_at)
                  order by m.created_at, m.id), '[]')
                from members m
                left join auth.users u on u.id = m.user_id
                left join sellers s on s.id = m.seller_id
                where m.tenant_id = v_t.id and m.role in ('admin', 'seller')));
end;
$$;

revoke execute on function super_get_tenant(uuid) from public, anon;
grant execute on function super_get_tenant(uuid) to authenticated;
