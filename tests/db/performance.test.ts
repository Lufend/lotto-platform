import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { randomUUID } from 'node:crypto'
import { asAnon, asUser, createTenant, createUser, sql } from './helpers'

/* eslint-disable @typescript-eslint/no-explicit-any */
// Plan 5 · Task 5 (migración 0029): random_available con muestreo adaptativo, admin_export_tickets con
// before_number y admin_raffle_sold_counts.
type Tenant = Awaited<ReturnType<typeof createTenant>>
type User = Awaited<ReturnType<typeof createUser>>

let a: Tenant, b: Tenant
let adminA: User, sellerA: User, adminB: User

beforeAll(async () => {
  a = await createTenant({ totalTickets: 2000, digits: 4 })
  b = await createTenant()
  adminA = await createUser()
  sellerA = await createUser()
  adminB = await createUser()
  const [s] = await sql`select id from sellers where tenant_id = ${a.tenantId} order by sort_order limit 1`
  await sql`insert into members(user_id, tenant_id, role) values (${adminA.id}, ${a.tenantId}, 'admin'), (${adminB.id}, ${b.tenantId}, 'admin')`
  await sql`insert into members(user_id, tenant_id, role, seller_id) values (${sellerA.id}, ${a.tenantId}, 'seller', ${s.id})`
})

afterAll(async () => {
  await a.cleanup()
  await b.cleanup()
  for (const u of [adminA, sellerA, adminB]) await u.cleanup()
  await sql.end()
})

/** Boletos de `numbers` (signo `sign`, 0 por omisión) con el estado dado, todos en un apartado nuevo. */
async function sell(t: Tenant, raffleId: string, numbers: number[], status = 'paid', sign = 0) {
  const [c] = await sql`insert into contacts(tenant_id, phone, name) values (${t.tenantId}, ${'77' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}, 'Ana')
    returning id`
  const [r] = await sql`insert into reservations(tenant_id, raffle_id, contact_id, idempotency_key)
    values (${t.tenantId}, ${raffleId}, ${c.id}, ${randomUUID()}) returning id`
  await sql`insert into tickets(raffle_id, sign, number, tenant_id, reservation_id, contact_id, status)
    select ${raffleId}, ${sign}, n, ${t.tenantId}, ${r.id}, ${c.id}, ${status} from unnest(${numbers}::int[]) as n`
}

async function newRaffle(t: Tenant, code: string, total: number) {
  const [r] = await sql`insert into raffles(tenant_id, code, name, title, total_tickets, digits, start_from, date_mode,
      is_active, is_ready_for_sale) values (${t.tenantId}, ${code}, ${code}, ${code}, ${total}, 5, 1, 'SOLD_OUT', true, true)
    returning id`
  return r.id as string
}

describe('random_available (muestreo adaptativo)', () => {
  test('85 % vendido: devuelve exactamente lo pedido, distintos, libres y en rango', async () => {
    const id = await newRaffle(a, 'P85', 2000)
    const sold = Array.from({ length: 2000 }, (_, i) => i + 1).filter((n) => n % 20 >= 3) // 1700 de 2000
    await sell(a, id, sold)
    const taken = new Set(sold)
    for (const want of [1, 10, 100, 300]) {
      const [{ r }] = await sql`select random_available(${id}, ${want}) as r`
      expect(r).toHaveLength(want)
      expect(new Set(r).size).toBe(want)
      for (const n of r as number[]) {
        expect(taken.has(n)).toBe(false)
        expect(n >= 1 && n <= 2000).toBe(true)
      }
    }
  })

  test('menos libres que lo pedido: devuelve todos los libres (barrido)', async () => {
    const id = await newRaffle(a, 'P99', 2000)
    const free = [7, 300, 1999]
    await sell(a, id, Array.from({ length: 2000 }, (_, i) => i + 1).filter((n) => !free.includes(n)))
    const [{ r }] = await sql`select random_available(${id}, 50) as r`
    expect([...(r as number[])].sort((x, y) => x - y)).toEqual(free)
    const [{ z }] = await sql`select random_available(${id}, 2) as z`
    expect(z).toHaveLength(2)
  })

  test('p_sign ≠ 0: solo cuenta los ocupados de ese signo', async () => {
    const [r] = await sql`insert into raffles(tenant_id, code, name, title, total_tickets, digits, start_from, date_mode,
        is_active, is_ready_for_sale, is_sign) values (${a.tenantId}, 'PSIGN', 'PSIGN', 'PSIGN', 60, 5, 1, 'SOLD_OUT', true, true, true)
      returning id`
    const id = r.id as string
    // Signo 3: libres solo 10, 20 y 30. Signo 4: todo libre salvo 1–5.
    await sell(a, id, Array.from({ length: 60 }, (_, i) => i + 1).filter((n) => ![10, 20, 30].includes(n)), 'paid', 3)
    await sell(a, id, [1, 2, 3, 4, 5], 'paid', 4)
    const [{ s3 }] = await sql`select random_available(${id}, 10, 3) as s3`
    expect([...(s3 as number[])].sort((x, y) => x - y)).toEqual([10, 20, 30])
    const [{ s4 }] = await sql`select random_available(${id}, 50, 4) as s4`
    expect(s4).toHaveLength(50)
    expect((s4 as number[]).some((n) => n <= 5)).toBe(false)
    const [{ s0 }] = await sql`select random_available(${id}, 60, 0) as s0`
    expect(s0).toHaveLength(60) // signo 0 sin boletos (no se usa en rifas con signo, pero la función no mezcla signos)
  })

  test('agotada: arreglo vacío', async () => {
    const id = await newRaffle(a, 'PFULL', 30)
    await sell(a, id, Array.from({ length: 30 }, (_, i) => i + 1))
    const [{ r }] = await sql`select random_available(${id}, 5) as r`
    expect(r).toEqual([])
  })
})

describe('admin_export_tickets before_number', () => {
  test('cota superior exclusiva junto con el cursor; no entero → invalid_input', async () => {
    const id = await newRaffle(a, 'PEXP', 100)
    await sell(a, id, [1, 2, 10, 11, 12, 50])
    const page = (after: [number, number] | null, f: object) =>
      asUser(adminA.id, async (tx) =>
        (await tx`select admin_export_tickets(${id}, ${sql.json(f as any)}, ${after?.[0] ?? null}, ${after?.[1] ?? null}, 100) as r`)[0].r,
      )
    const r1: any = await page([9, 12], { before_number: '12' })
    expect(r1.items.map((x: any) => x.number)).toEqual([10, 11])
    const r2: any = await page(null, { before_number: 11 })
    expect(r2.items.map((x: any) => x.number)).toEqual([1, 2, 10])
    const r3: any = await page(null, {})
    expect(r3.items.map((x: any) => x.number)).toEqual([1, 2, 10, 11, 12, 50])
    await expect(page(null, { before_number: '1.5' })).rejects.toThrow(/invalid_input/)
    await expect(page(null, { before_number: 'x' })).rejects.toThrow(/invalid_input/)
  })
})

describe('admin_export_tickets fuera del rango de la rifa', () => {
  test('sin before_number y con cursor (-1, -1) salen boletos abajo de start_from y arriba del final', async () => {
    const [r] = await sql`insert into raffles(tenant_id, code, name, title, total_tickets, digits, start_from, date_mode,
        is_active, is_ready_for_sale) values (${a.tenantId}, 'PRNG', 'PRNG', 'PRNG', 100, 5, 100, 'SOLD_OUT', true, true)
      returning id`
    const id = r.id as string
    await sell(a, id, [3, 99, 100, 150, 199, 200, 5000])
    const page = (after: [number, number] | null, f: object) =>
      asUser(adminA.id, async (tx) =>
        (await tx`select admin_export_tickets(${id}, ${sql.json(f as any)}, ${after?.[0] ?? null}, ${after?.[1] ?? null}, 100) as r`)[0].r,
      )
    const all: any = await page([-1, -1], {})
    expect(all.items.map((x: any) => x.number)).toEqual([3, 99, 100, 150, 199, 200, 5000])
    const head: any = await page([-1, -1], { before_number: 150 })
    expect(head.items.map((x: any) => x.number)).toEqual([3, 99, 100])
    const tail: any = await page([149, 12], {})
    expect(tail.items.map((x: any) => x.number)).toEqual([150, 199, 200, 5000])
  })
})

describe('admin_raffle_sold_counts', () => {
  test('pagados por rifa en una llamada (sin pagados → 0); solo admin/superadmin del cliente', async () => {
    const id1 = await newRaffle(b, 'C1', 100)
    const id2 = await newRaffle(b, 'C2', 100)
    await sell(b, id1, [1, 2, 3])
    await sell(b, id1, [4, 5], 'reserved')
    await sell(b, id2, [9], 'in_review')
    const rows = await asUser(adminB.id, (tx) => tx`select raffle_id, sold from admin_raffle_sold_counts(${b.tenantId})`)
    const m = new Map(rows.map((r: any) => [r.raffle_id, Number(r.sold)]))
    expect(m.get(id1)).toBe(3)
    expect(m.get(id2)).toBe(0)
    expect(m.get(b.raffleId)).toBe(0)
    expect(m.size).toBe(3)

    await expect(asUser(adminA.id, (tx) => tx`select * from admin_raffle_sold_counts(${b.tenantId})`)).rejects.toThrow(/forbidden/)
    await expect(asUser(sellerA.id, (tx) => tx`select * from admin_raffle_sold_counts(${a.tenantId})`)).rejects.toThrow(/forbidden/)
    await expect(asUser(adminB.id, (tx) => tx`select * from admin_raffle_sold_counts(${null})`)).rejects.toThrow(/invalid_input/)
    await expect(asAnon((tx) => tx`select * from admin_raffle_sold_counts(${b.tenantId})`)).rejects.toThrow(/permission denied/)
  })

  test('cliente suspendido: la lectura sigue funcionando', async () => {
    await sql`update tenants set status = 'suspended' where id = ${b.tenantId}`
    try {
      const rows = await asUser(adminB.id, (tx) => tx`select raffle_id from admin_raffle_sold_counts(${b.tenantId})`)
      expect(rows.length).toBeGreaterThan(0)
    } finally {
      await sql`update tenants set status = 'active' where id = ${b.tenantId}`
    }
  })
})
