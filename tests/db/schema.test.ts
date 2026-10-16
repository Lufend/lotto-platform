import { afterAll, describe, expect, test } from 'vitest'
import { createTenant, createUser, sql } from './helpers'

afterAll(async () => {
  await sql.end()
})

async function mkReservation(t: { tenantId: string; raffleId: string }) {
  const [c] = await sql`insert into contacts(tenant_id, phone, name) values (${t.tenantId}, '8991234567', 'JUAN') returning id`
  const [r] = await sql`insert into reservations(tenant_id, raffle_id, contact_id, folio, idempotency_key)
    values (${t.tenantId}, ${t.raffleId}, ${c.id}, 'JUAN123456', gen_random_uuid()) returning id`
  return { contactId: c.id as string, resId: r.id as string }
}

describe('esquema principal', () => {
  test('PK impide boleto duplicado', async () => {
    const t = await createTenant()
    try {
      const { resId, contactId } = await mkReservation(t)
      const ins = (n: number) => sql`insert into tickets(raffle_id, sign, number, tenant_id, reservation_id, contact_id, status)
        values (${t.raffleId}, 0, ${n}, ${t.tenantId}, ${resId}, ${contactId}, 'reserved')`
      await ins(5)
      await expect(ins(5)).rejects.toThrow(/duplicate key/)
    } finally {
      await t.cleanup()
    }
  })

  test('createTenant siembra paquetes S245 {1:59, 10:590}', async () => {
    const t = await createTenant()
    try {
      const rows = await sql`select qty, total::float8 as total from raffle_price_packages
        where raffle_id = ${t.raffleId} order by qty`
      expect(Object.fromEntries(rows.map((r) => [r.qty, r.total]))).toEqual({ 1: 59, 10: 590 })
    } finally {
      await t.cleanup()
    }
  })

  test('código de rifa único sin mayúsculas', async () => {
    const t = await createTenant()
    try {
      await expect(
        sql`insert into raffles(tenant_id, code, name, title, total_tickets, digits)
          values (${t.tenantId}, 't001', 'x', 'x', 10, 2)`,
      ).rejects.toThrow(/duplicate key/)
    } finally {
      await t.cleanup()
    }
  })

  test('todas las tablas tienen RLS activo', async () => {
    const rows = await sql`select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`
    expect(rows.map((r) => r.relname)).toEqual([])
  })

  test('updated_at se actualiza con el trigger', async () => {
    const t = await createTenant()
    try {
      const [a] = await sql`select updated_at from tenants where id = ${t.tenantId}`
      await sql`select pg_sleep(0.05)`
      await sql`update tenants set name = 'otro' where id = ${t.tenantId}`
      const [b] = await sql`select updated_at from tenants where id = ${t.tenantId}`
      expect(b.updated_at.getTime()).toBeGreaterThan(a.updated_at.getTime())
    } finally {
      await t.cleanup()
    }
  })

  test('createUser y membresía única por (user, tenant) incluido superadmin', async () => {
    const u = await createUser()
    const t = await createTenant()
    try {
      await sql`insert into members(user_id, tenant_id, role) values (${u.id}, ${t.tenantId}, 'admin')`
      const [s] = await sql`select id from sellers where tenant_id = ${t.tenantId} limit 1`
      await expect(sql`insert into members(user_id, tenant_id, role, seller_id) values (${u.id}, ${t.tenantId}, 'seller', ${s.id})`)
        .rejects.toThrow(/duplicate key/)
      await sql`insert into members(user_id, tenant_id, role) values (${u.id}, null, 'superadmin')`
      await expect(sql`insert into members(user_id, tenant_id, role) values (${u.id}, null, 'superadmin')`)
        .rejects.toThrow(/duplicate key/)
    } finally {
      await t.cleanup()
      await u.cleanup()
    }
  })
})

describe('limpieza tras §13 (0028)', () => {
  test('columnas y funciones retiradas ya no existen', async () => {
    const cols = await sql`select table_name, column_name from information_schema.columns
      where table_schema = 'public' and (column_name = 'free_redirect_whatsapp' or (table_name = 'tenants' and column_name = 'templates'))`
    expect(cols).toEqual([])
    const [fn] = await sql`select to_regprocedure('public.panel_valid_templates(jsonb)') as f`
    expect(fn.f).toBeNull()
  })

  test('ningún cliente conserva after_reserve / include_previous_unpaid en settings', async () => {
    const [r] = await sql`select count(*)::int as n from tenants
      where settings ? 'after_reserve' or settings ? 'include_previous_unpaid'`
    expect(r.n).toBe(0)
  })

  test('public_raffles conserva solo lectura para anon/authenticated', async () => {
    const [r] = await sql`select has_table_privilege('anon', 'public_raffles', 'select') as anon_sel,
      has_table_privilege('anon', 'public_raffles', 'insert') as anon_ins,
      has_table_privilege('authenticated', 'public_raffles', 'update') as auth_upd`
    expect(r).toEqual({ anon_sel: true, anon_ins: false, auth_upd: false })
  })
})
