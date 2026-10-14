import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { asAnon, asUser, createTenant, createUser, sql } from './helpers'

type T = Awaited<ReturnType<typeof createTenant>>
let a: T, b: T
let userA: { id: string; cleanup(): Promise<void> }
let userB: { id: string; cleanup(): Promise<void> }
let superU: { id: string; cleanup(): Promise<void> }
let sellerU: { id: string; cleanup(): Promise<void> }
let sellerIdA: string
let otherSellerIdA: string
let contactA: string, contactB: string, contactOther: string

async function mkTicket(t: T, contactId: string, sellerId: string, n: number) {
  const [r] = await sql`insert into reservations(tenant_id, raffle_id, contact_id, seller_id, folio, idempotency_key)
    values (${t.tenantId}, ${t.raffleId}, ${contactId}, ${sellerId}, ${'F' + n}, gen_random_uuid()) returning id`
  await sql`insert into tickets(raffle_id, sign, number, tenant_id, reservation_id, contact_id, seller_id, status)
    values (${t.raffleId}, 0, ${n}, ${t.tenantId}, ${r.id}, ${contactId}, ${sellerId}, 'reserved')`
}

beforeAll(async () => {
  a = await createTenant()
  b = await createTenant()
  userA = await createUser()
  userB = await createUser()
  superU = await createUser()
  sellerU = await createUser()
  const sa = await sql`select id from sellers where tenant_id = ${a.tenantId} order by sort_order`
  sellerIdA = sa[0].id
  otherSellerIdA = sa[1].id
  await sql`insert into members(user_id, tenant_id, role) values (${userA.id}, ${a.tenantId}, 'admin'), (${userB.id}, ${b.tenantId}, 'admin')`
  await sql`insert into members(user_id, tenant_id, role) values (${superU.id}, null, 'superadmin')`
  await sql`insert into members(user_id, tenant_id, role, seller_id) values (${sellerU.id}, ${a.tenantId}, 'seller', ${sellerIdA})`
  const ins = async (t: T, phone: string) =>
    (await sql`insert into contacts(tenant_id, phone, name) values (${t.tenantId}, ${phone}, 'X') returning id`)[0].id as string
  contactA = await ins(a, '8991111111')
  contactOther = await ins(a, '8992222222')
  contactB = await ins(b, '8993333333')
  await mkTicket(a, contactA, sellerIdA, 1)
  await mkTicket(a, contactOther, otherSellerIdA, 2)
  await sql`insert into payment_proofs(tenant_id, raffle_id, contact_id, storage_path) values (${a.tenantId}, ${a.raffleId}, ${contactA}, 'p1')`
  await sql`insert into payment_proofs(tenant_id, raffle_id, contact_id, storage_path) values (${a.tenantId}, ${a.raffleId}, ${contactOther}, 'p2')`
})

afterAll(async () => {
  await Promise.all([a?.cleanup(), b?.cleanup()])
  await Promise.all([userA, userB, superU, sellerU].map((u) => u?.cleanup()))
  await sql.end()
})

describe('RLS', () => {
  test('anon no puede insertar ni leer tablas', async () => {
    await expect(asAnon((tx) => tx`insert into contacts(tenant_id, phone) values (${a.tenantId}, '8990000000')`)).rejects.toThrow(/permission denied/)
    await expect(asAnon((tx) => tx`select * from contacts`)).rejects.toThrow(/permission denied/)
    await expect(asAnon((tx) => tx`select * from raffles`)).rejects.toThrow(/permission denied/)
  })

  test('authenticated no tiene insert/update/delete en tablas', async () => {
    await expect(asUser(userA.id, (tx) => tx`insert into contacts(tenant_id, phone) values (${a.tenantId}, '8990000000')`)).rejects.toThrow(/permission denied/)
    await expect(asUser(userA.id, (tx) => tx`delete from contacts where tenant_id = ${a.tenantId}`)).rejects.toThrow(/permission denied/)
  })

  test('admin de A no ve datos de B ni puede actualizarlos', async () => {
    expect(await asUser(userA.id, (tx) => tx`select * from contacts where tenant_id = ${b.tenantId}`)).toHaveLength(0)
    expect(await asUser(userA.id, (tx) => tx`select * from raffles where tenant_id = ${b.tenantId}`)).toHaveLength(0)
    expect(await asUser(userA.id, (tx) => tx`select * from contacts where tenant_id = ${a.tenantId}`)).toHaveLength(2)
    // sin grant de UPDATE falla con permission denied (equivale a count 0: no puede modificar)
    await expect(asUser(userA.id, (tx) => tx`update raffles set name='x' where id=${b.raffleId}`)).rejects.toThrow(/permission denied/)
    const [r] = await sql`select name from raffles where id = ${b.raffleId}`
    expect(r.name).toBe('T001')
  })

  test('vendedor solo ve sus boletos, reservas, comprobantes y contactos vinculados', async () => {
    const tickets = await asUser(sellerU.id, (tx) => tx`select number from tickets`)
    expect(tickets.map((t) => t.number)).toEqual([1])
    expect(await asUser(sellerU.id, (tx) => tx`select id from reservations`)).toHaveLength(1)
    const proofs = await asUser(sellerU.id, (tx) => tx`select storage_path from payment_proofs`)
    expect(proofs.map((p) => p.storage_path)).toEqual(['p1'])
    const contacts = await asUser(sellerU.id, (tx) => tx`select id from contacts`)
    expect(contacts.map((c) => c.id)).toEqual([contactA])
    // lee rifas de su tenant, no de otros; no ve audit_log
    expect(await asUser(sellerU.id, (tx) => tx`select id from raffles`)).toHaveLength(1)
    expect(await asUser(sellerU.id, (tx) => tx`select id from audit_log`)).toHaveLength(0)
  })

  test('superadmin ve todo', async () => {
    const rows = await asUser(superU.id, (tx) => tx`select id from contacts where id in (${contactA}, ${contactB})`)
    expect(rows).toHaveLength(2)
    expect((await asUser(superU.id, (tx) => tx`select id from tenants where id in (${a.tenantId}, ${b.tenantId})`))).toHaveLength(2)
  })

  test('auth_role y auth_seller_id', async () => {
    const f = (id: string, t: string) => asUser(id, (tx) => tx`select auth_role(${t}::uuid) as r, auth_seller_id(${t}::uuid) as s`)
    expect((await f(userA.id, a.tenantId))[0].r).toBe('admin')
    expect((await f(userA.id, b.tenantId))[0].r).toBeNull()
    expect((await f(superU.id, b.tenantId))[0].r).toBe('superadmin')
    const s = (await f(sellerU.id, a.tenantId))[0]
    expect(s.r).toBe('seller')
    expect(s.s).toBe(sellerIdA)
  })

  test('usuario sin membresía no ve nada', async () => {
    const u = await createUser()
    try {
      expect(await asUser(u.id, (tx) => tx`select id from contacts`)).toHaveLength(0)
      expect(await asUser(u.id, (tx) => tx`select id from tenants`)).toHaveLength(0)
    } finally {
      await u.cleanup()
    }
  })
})

describe('vistas públicas', () => {
  test('vista pública no expone marketing/ajustes/contactos', async () => {
    const cols = async (v: string) =>
      (await sql`select column_name from information_schema.columns where table_schema='public' and table_name=${v}`).map((c) => c.column_name as string)
    const tenant = await cols('public_tenant')
    for (const c of ['marketing', 'settings', 'templates']) expect(tenant).not.toContain(c)
    expect(tenant).toContain('slug')
    const all = [...tenant, ...(await cols('public_raffles')), ...(await cols('public_price_packages')), ...(await cols('public_payment_accounts')), ...(await cols('public_covers'))]
    for (const c of ['phone', 'contact_id', 'last_name', 'reminder_1', 'reminder_2']) expect(all).not.toContain(c)
  })

  test('anon lee vistas y no ve rifas no listas ni cuentas inactivas', async () => {
    await sql`update raffles set is_ready_for_sale = false where id = ${b.raffleId}`
    await sql`insert into payment_accounts(tenant_id, type, bank, active) values (${a.tenantId}, 'card', 'BBVA', true), (${a.tenantId}, 'oxxo', 'OXXO', false)`
    const raffles = await asAnon((tx) => tx`select id from public_raffles where id in (${a.raffleId}, ${b.raffleId})`)
    expect(raffles.map((r) => r.id)).toEqual([a.raffleId])
    const pk = await asAnon((tx) => tx`select qty from public_price_packages where raffle_id = ${a.raffleId} order by qty`)
    expect(pk.map((p) => p.qty)).toEqual([1, 10])
    expect(await asAnon((tx) => tx`select 1 from public_price_packages where raffle_id = ${b.raffleId}`)).toHaveLength(0)
    const pa = await asAnon((tx) => tx`select bank from public_payment_accounts where tenant_id = ${a.tenantId}`)
    expect(pa.map((p) => p.bank)).toEqual(['BBVA'])
    expect(await asAnon((tx) => tx`select slug from public_tenant where id = ${a.tenantId}`)).toHaveLength(1)
    const [cvA] = await sql`insert into covers(tenant_id, image_url) values (${a.tenantId}, 'a.jpg') returning id`
    const [cvB] = await sql`insert into covers(tenant_id, image_url) values (${b.tenantId}, 'b.jpg') returning id`
    await sql`update tenants set status = 'suspended' where id = ${b.tenantId}`
    const covers = await asAnon((tx) => tx`select id from public_covers where id in (${cvA.id}, ${cvB.id})`)
    expect(covers.map((c) => c.id)).toEqual([cvA.id])
    await sql`update tenants set status = 'active' where id = ${b.tenantId}`
  })

  test('tenant suspendido no aparece en vistas públicas', async () => {
    await sql`update tenants set status = 'suspended' where id = ${b.tenantId}`
    await sql`update raffles set is_ready_for_sale = true where id = ${b.raffleId}`
    expect(await asAnon((tx) => tx`select 1 from public_tenant where id = ${b.tenantId}`)).toHaveLength(0)
    expect(await asAnon((tx) => tx`select 1 from public_raffles where id = ${b.raffleId}`)).toHaveLength(0)
  })
})
