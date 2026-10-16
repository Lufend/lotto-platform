import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { randomUUID } from 'node:crypto'
import { asAnon, createTenant, sql } from './helpers'
import { bitmapFromBase64, countTaken, isTaken } from '@/lib/domain/bitmap'

afterAll(async () => {
  await sql.end()
})

async function occupy(tenantId: string, raffleId: string, numbers: number[], sign = 0) {
  const [c] = await sql`insert into contacts(tenant_id, phone) values (${tenantId}, ${'899' + String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}) returning id`
  const [r] = await sql`insert into reservations(tenant_id, raffle_id, contact_id, idempotency_key)
    values (${tenantId}, ${raffleId}, ${c.id}, ${randomUUID()}) returning id`
  for (const n of numbers) {
    await sql`insert into tickets(raffle_id, sign, number, tenant_id, reservation_id, contact_id, status)
      values (${raffleId}, ${sign}, ${n}, ${tenantId}, ${r.id}, ${c.id}, 'reserved')`
  }
}

describe('lectura pública', () => {
  let t: Awaited<ReturnType<typeof createTenant>>
  beforeAll(async () => {
    t = await createTenant()
    await occupy(t.tenantId, t.raffleId, [1, 8, 9, 1000])
    await occupy(t.tenantId, t.raffleId, [2], 3)
  })
  afterAll(async () => {
    await t.cleanup()
  })

  test('bitmap coincide con TS', async () => {
    const [{ b }] = await sql`select get_taken_bitmap(${t.raffleId}) as b`
    expect(b).not.toContain('\n')
    const bits = bitmapFromBase64(b)
    expect(bits.length).toBe(125)
    expect([1, 8, 9, 1000].every((n) => isTaken(bits, n, 1))).toBe(true)
    expect(isTaken(bits, 2, 1)).toBe(false)
    expect(countTaken(bits)).toBe(4)
  })

  test('bitmap respeta sign', async () => {
    const [{ b }] = await sql`select get_taken_bitmap(${t.raffleId}, 3) as b`
    const bits = bitmapFromBase64(b)
    expect(isTaken(bits, 2, 1)).toBe(true)
    expect(countTaken(bits)).toBe(1)
  })

  test('start_from 0 usa el bit 0', async () => {
    const z = await createTenant({ startFrom: 0, totalTickets: 100 })
    try {
      await occupy(z.tenantId, z.raffleId, [0, 99])
      const [{ b }] = await sql`select get_taken_bitmap(${z.raffleId}) as b`
      const bits = bitmapFromBase64(b)
      expect(bits.length).toBe(13)
      expect(isTaken(bits, 0, 0)).toBe(true)
      expect(isTaken(bits, 99, 0)).toBe(true)
      expect(countTaken(bits)).toBe(2)
      const [{ r }] = await sql`select search_numbers(${z.raffleId}, 'exact', '0') as r`
      expect(r).toEqual([])
    } finally {
      await z.cleanup()
    }
  })

  test('search exact disponible y ocupado', async () => {
    const [{ a }] = await sql`select search_numbers(${t.raffleId}, 'exact', '10') as a`
    const [{ b }] = await sql`select search_numbers(${t.raffleId}, 'exact', '9') as b`
    const [{ c }] = await sql`select search_numbers(${t.raffleId}, 'exact', '5000') as c`
    expect(a).toEqual([10])
    expect(b).toEqual([])
    expect(c).toEqual([])
  })

  test('search contains', async () => {
    const [{ r }] = await sql`select search_numbers(${t.raffleId}, 'contains', '99') as r`
    expect(r).toContain(99)
    expect(r).toContain(199)
    expect(r).toContain(990)
    expect([...r].sort((a: number, b: number) => a - b)).toEqual(r)
    const [{ o }] = await sql`select search_numbers(${t.raffleId}, 'contains', '00') as o`
    expect(o).not.toContain(1000)
    const [{ l }] = await sql`select search_numbers(${t.raffleId}, 'contains', '1', 0, 5) as l`
    expect(l).toEqual([10, 11, 12, 13, 14])
  })

  test('search entrada inválida', async () => {
    await expect(sql`select search_numbers(${t.raffleId}, 'contains', 'a1')`).rejects.toThrow(/invalid_input/)
    await expect(sql`select search_numbers(${t.raffleId}, 'like', '1')`).rejects.toThrow(/invalid_input/)
  })

  test('rifa inexistente → not_found', async () => {
    const id = randomUUID()
    await expect(sql`select get_taken_bitmap(${id})`).rejects.toThrow(/not_found/)
    await expect(sql`select search_numbers(${id}, 'exact', '1')`).rejects.toThrow(/not_found/)
    await expect(sql`select random_available(${id}, 1)`).rejects.toThrow(/not_found/)
  })

  test('random_available', async () => {
    const [{ r }] = await sql`select random_available(${t.raffleId}, 50) as r`
    expect(r.length).toBe(50)
    expect(new Set(r).size).toBe(50)
    expect(r.every((n: number) => n >= 1 && n <= 1000 && ![1, 8, 9, 1000].includes(n))).toBe(true)
  })

  test('random_available acota a 1000', async () => {
    const [{ r }] = await sql`select random_available(${t.raffleId}, 5000) as r`
    expect(r.length).toBe(996)
    expect(new Set(r).size).toBe(996)
  })

  test('random_available casi agotada y p_count<=0', async () => {
    const [{ r }] = await sql`select random_available(${t.raffleId}, 0) as r`
    expect(r).toEqual([])
    const z = await createTenant({ totalTickets: 50 })
    try {
      await occupy(z.tenantId, z.raffleId, Array.from({ length: 48 }, (_, i) => i + 1))
      const [{ s }] = await sql`select random_available(${z.raffleId}, 10) as s`
      expect([...s].sort((a: number, b: number) => a - b)).toEqual([49, 50])
    } finally {
      await z.cleanup()
    }
  })

  test('anon no puede ejecutar', async () => {
    await expect(asAnon((tx) => tx`select get_taken_bitmap(${t.raffleId})`)).rejects.toThrow(/permission denied/)
  })
})
