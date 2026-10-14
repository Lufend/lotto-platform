import { afterAll, describe, expect, test } from 'vitest'
import { createTenant, sql } from './helpers'
import { priceFor } from '@/lib/domain/pricing'
import { pickSeller } from '@/lib/domain/rotation'
import cases from '@/lib/domain/__tests__/fixtures/opportunities.json'

afterAll(async () => {
  await sql.end()
})

type Case = { number: number; offsets: number[]; type: string; digits: number; expected: number[] }

describe('paridad SQL vs TS', () => {
  test.each(cases as Case[])('extra_numbers = TS %#', async (c) => {
    const [{ r }] = await sql`select extra_numbers(${c.number}, ${c.offsets}::int[], ${c.type}, ${c.digits}) as r`
    expect(r).toEqual(c.expected)
  })

  test('mixed tope sin NaN', async () => {
    const [{ r }] = await sql`select extra_numbers(60000, '{60000}'::int[], 'mixed', 5) as r`
    expect(r).toEqual([])
  })

  test('tipo desconocido y offsets vacíos devuelven arreglo vacío', async () => {
    const [{ a, b }] = await sql`select extra_numbers(1, '{10}'::int[], 'x', 5) as a, extra_numbers(1, '{}'::int[], 'direct', 5) as b`
    expect(a).toEqual([])
    expect(b).toEqual([])
  })

  test.each([1, 2, 10, 11, 17, 37])('price_for(%i) = priceFor', async (q) => {
    const t = await createTenant()
    try {
      const [{ r }] = await sql`select price_for(${t.raffleId}, ${q}) as r`
      expect(Number(r)).toBe(priceFor([{ qty: 1, total: 59 }, { qty: 10, total: 590 }], q).total)
    } finally {
      await t.cleanup()
    }
  })

  test('price_for: qty<=0 → 0, rifa gratis → 0, sin paquetes → 0', async () => {
    const t = await createTenant()
    try {
      const [{ z }] = await sql`select price_for(${t.raffleId}, 0) as z`
      expect(Number(z)).toBe(0)
      await sql`update raffles set is_free = true where id = ${t.raffleId}`
      const [{ f }] = await sql`select price_for(${t.raffleId}, 5) as f`
      expect(Number(f)).toBe(0)
      await sql`update raffles set is_free = false where id = ${t.raffleId}`
      await sql`delete from raffle_price_packages where raffle_id = ${t.raffleId}`
      const [{ n }] = await sql`select price_for(${t.raffleId}, 5) as n`
      expect(Number(n)).toBe(0)
    } finally {
      await t.cleanup()
    }
  })

  test('price_for: sin paquete de 1 usa total/qty del menor', async () => {
    const t = await createTenant()
    try {
      await sql`delete from raffle_price_packages where raffle_id = ${t.raffleId} and qty = 1`
      const [{ r }] = await sql`select price_for(${t.raffleId}, 13) as r`
      expect(Number(r)).toBe(priceFor([{ qty: 10, total: 590 }], 13).total)
    } finally {
      await t.cleanup()
    }
  })

  test('pick_seller rota por minuto', async () => {
    const t = await createTenant()
    try {
      const sellers = await sql`select id from sellers where tenant_id = ${t.tenantId} order by sort_order, id`
      const ids = sellers.map((s) => s.id as string)
      for (const [iso, idx] of [['2026-10-14T10:00:00Z', 0], ['2026-10-14T10:01:00Z', 1], ['2026-10-14T10:02:30Z', 0]] as const) {
        const [{ r }] = await sql`select pick_seller(${t.tenantId}, ${t.raffleId}, ${iso}::timestamptz) as r`
        expect(r).toBe(ids[idx])
        expect(r).toBe(pickSeller(ids, new Date(iso)))
      }
    } finally {
      await t.cleanup()
    }
  })

  test('pick_seller: sin raffle_sellers usa in_rotation; sin vendedores → null', async () => {
    const t = await createTenant()
    try {
      await sql`delete from raffle_sellers where raffle_id = ${t.raffleId}`
      const ids = (await sql`select id from sellers where tenant_id = ${t.tenantId} order by sort_order, id`).map((s) => s.id as string)
      const [{ r }] = await sql`select pick_seller(${t.tenantId}, ${t.raffleId}, '2026-10-14T10:01:00Z'::timestamptz) as r`
      expect(r).toBe(ids[1])
      await sql`update sellers set in_rotation = false where tenant_id = ${t.tenantId}`
      const [{ n }] = await sql`select pick_seller(${t.tenantId}, ${t.raffleId}, '2026-10-14T10:01:00Z'::timestamptz) as n`
      expect(n).toBeNull()
    } finally {
      await t.cleanup()
    }
  })
})
