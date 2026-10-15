import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { randomUUID } from 'node:crypto'
import { createTenant, createUser, sql } from './helpers'

type Tenant = Awaited<ReturnType<typeof createTenant>>
const tenants: Tenant[] = []
async function tenant() {
  const t = await createTenant()
  tenants.push(t)
  return t
}
const rndPhone = () => '76' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0')

afterAll(async () => {
  for (const t of tenants) await t.cleanup()
  await sql.end()
})

/** Contacto + reserva + boleto `n` en la rifa del tenant. */
async function occupy(t: Tenant, n: number, sellerId: string | null = null) {
  const [c] = await sql`insert into contacts(tenant_id, phone) values (${t.tenantId}, ${rndPhone()}) returning id`
  const [r] = await sql`insert into reservations(tenant_id, raffle_id, contact_id, seller_id, idempotency_key)
    values (${t.tenantId}, ${t.raffleId}, ${c.id}, ${sellerId}, ${randomUUID()}) returning id`
  await sql`insert into tickets(raffle_id, sign, number, tenant_id, reservation_id, contact_id, seller_id, status)
    values (${t.raffleId}, 0, ${n}, ${t.tenantId}, ${r.id}, ${c.id}, ${sellerId}, 'reserved')`
  return { contactId: c.id as string, reservationId: r.id as string }
}

describe('integridad entre tenants', () => {
  let a: Tenant, b: Tenant
  beforeAll(async () => {
    a = await tenant()
    b = await tenant()
  })

  test('ticket con tenant_id de A y raffle_id de B → foreign key', async () => {
    const { contactId, reservationId } = await occupy(a, 1)
    await expect(sql`insert into tickets(raffle_id, sign, number, tenant_id, reservation_id, contact_id, status)
      values (${b.raffleId}, 0, 2, ${a.tenantId}, ${reservationId}, ${contactId}, 'reserved')`).rejects.toThrow(/foreign key/)
  })

  test('reserva con contacto de otro tenant → foreign key', async () => {
    const [cb] = await sql`insert into contacts(tenant_id, phone) values (${b.tenantId}, ${rndPhone()}) returning id`
    await expect(sql`insert into reservations(tenant_id, raffle_id, contact_id, idempotency_key)
      values (${a.tenantId}, ${a.raffleId}, ${cb.id}, ${randomUUID()})`).rejects.toThrow(/foreign key/)
  })

  test('raffle_sellers con vendedor de otro tenant → foreign key', async () => {
    const [sb] = await sql`select id from sellers where tenant_id = ${b.tenantId} limit 1`
    await expect(sql`insert into raffle_sellers(tenant_id, raffle_id, seller_id) values (${a.tenantId}, ${a.raffleId}, ${sb.id})`)
      .rejects.toThrow(/foreign key/)
  })

  test('borrar vendedor deja seller_id nulo y conserva tenant_id', async () => {
    const t = await tenant()
    const [s] = await sql`insert into sellers(tenant_id, name, phone, in_rotation) values (${t.tenantId}, 'Tmp', '8990000009', false) returning id`
    const { reservationId } = await occupy(t, 5, s.id)
    await sql`delete from sellers where id = ${s.id}`
    const [tk] = await sql`select seller_id, tenant_id from tickets where raffle_id = ${t.raffleId} and number = 5`
    expect(tk.seller_id).toBeNull()
    expect(tk.tenant_id).toBe(t.tenantId)
    const [res] = await sql`select seller_id, tenant_id from reservations where id = ${reservationId}`
    expect(res.seller_id).toBeNull()
    expect(res.tenant_id).toBe(t.tenantId)
  })
})

describe('checks', () => {
  let t: Tenant
  beforeAll(async () => {
    t = await tenant()
  })

  test('members seller sin seller_id → check', async () => {
    const u = await createUser()
    try {
      await expect(sql`insert into members(user_id, tenant_id, role) values (${u.id}, ${t.tenantId}, 'seller')`)
        .rejects.toThrow(/check constraint/)
    } finally {
      await u.cleanup()
    }
  })

  test('contacts.phone de 5 dígitos → check', async () => {
    await expect(sql`insert into contacts(tenant_id, phone) values (${t.tenantId}, '12345')`).rejects.toThrow(/check constraint/)
  })

  test('sellers.phone inválido → check', async () => {
    await expect(sql`insert into sellers(tenant_id, name, phone) values (${t.tenantId}, 'X', '899-000-0001')`)
      .rejects.toThrow(/check constraint/)
  })

  test('tenants.primary_phone inválido → check; null y 10 dígitos ok', async () => {
    await expect(sql`update tenants set primary_phone = '+528991231234' where id = ${t.tenantId}`).rejects.toThrow(/check constraint/)
    await sql`update tenants set primary_phone = '8991231234' where id = ${t.tenantId}`
    await sql`update tenants set primary_phone = null where id = ${t.tenantId}`
  })
})

describe('raffles_shape_guard', () => {
  test('rifa con 1 boleto: cambiar forma → raffle_has_tickets; título u otros valores iguales ok', async () => {
    const t = await tenant()
    await occupy(t, 7)
    await expect(sql`update raffles set total_tickets = 2000 where id = ${t.raffleId}`).rejects.toThrow(/raffle_has_tickets/)
    await expect(sql`update raffles set digits = 6 where id = ${t.raffleId}`).rejects.toThrow(/raffle_has_tickets/)
    await expect(sql`update raffles set start_from = 0 where id = ${t.raffleId}`).rejects.toThrow(/raffle_has_tickets/)
    await expect(sql`update raffles set is_sign = true where id = ${t.raffleId}`).rejects.toThrow(/raffle_has_tickets/)
    await sql`update raffles set title = 'Nuevo título' where id = ${t.raffleId}`
    await sql`update raffles set total_tickets = 1000, digits = 5, start_from = 1, is_sign = false where id = ${t.raffleId}`
    const [r] = await sql`select title from raffles where id = ${t.raffleId}`
    expect(r.title).toBe('Nuevo título')
  })

  test('rifa sin boletos: cambiar total_tickets ok', async () => {
    const t = await tenant()
    await sql`update raffles set total_tickets = 2000 where id = ${t.raffleId}`
    const [r] = await sql`select total_tickets from raffles where id = ${t.raffleId}`
    expect(r.total_tickets).toBe(2000)
  })
})

describe('reserve_tickets_internal', () => {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const internal = (p: object, ip: string, limits: boolean, sellerId: string | null): Promise<any> =>
    sql`select reserve_tickets_internal(${sql.json(p as any)}, ${ip}::text, ${limits}::boolean, ${sellerId}::uuid) as r`.then((x) => x[0].r)

  test('sin límites y con vendedor forzado: no toca rate_limits y asigna ese vendedor', async () => {
    const t = await tenant()
    const [sx] = await sql`insert into sellers(tenant_id, name, phone, in_rotation) values (${t.tenantId}, 'Fuera de rotación', '8990000077', false) returning id`
    const phone = rndPhone()
    const ip = `203.0.113.${Math.floor(Math.random() * 250)}`
    const r = await internal({
      tenant_id: t.tenantId, raffle_id: t.raffleId, phone, name: 'Ana', numbers: [40, 41], idempotency_key: randomUUID(),
    }, ip, false, sx.id)
    expect(r.ok).toEqual([40, 41])
    expect(r.seller_phone).toBe('8990000077')
    const [res] = await sql`select seller_id from reservations where id = ${r.reservation_id}`
    expect(res.seller_id).toBe(sx.id)
    const tk = await sql`select seller_id from tickets where reservation_id = ${r.reservation_id}`
    expect(tk.every((x) => x.seller_id === sx.id)).toBe(true)
    const [{ n }] = await sql`select count(*)::int as n from rate_limits
      where key = ${'reserve:ip:' + ip} or key = ${'reserve:phone:' + t.tenantId + ':' + phone}`
    expect(n).toBe(0)
  })

  test('vendedor de otro tenant → invalid_input', async () => {
    const t = await tenant()
    const o = await tenant()
    const [so] = await sql`select id from sellers where tenant_id = ${o.tenantId} limit 1`
    await expect(internal({
      tenant_id: t.tenantId, raffle_id: t.raffleId, phone: rndPhone(), name: 'Ana', numbers: [42], idempotency_key: randomUUID(),
    }, '203.0.113.1', false, so.id)).rejects.toThrow(/invalid_input/)
  })

  test('nadie salvo el dueño puede ejecutarla', async () => {
    const [p] = await sql`select
      has_function_privilege('anon', 'reserve_tickets_internal(jsonb, text, boolean, uuid)', 'execute') as anon,
      has_function_privilege('authenticated', 'reserve_tickets_internal(jsonb, text, boolean, uuid)', 'execute') as auth,
      has_function_privilege('service_role', 'reserve_tickets_internal(jsonb, text, boolean, uuid)', 'execute') as svc,
      has_function_privilege('service_role', 'reserve_tickets(jsonb, text)', 'execute') as svc_public`
    expect(p).toEqual({ anon: false, auth: false, svc: false, svc_public: true })
  })
})
