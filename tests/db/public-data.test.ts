import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createTenant, sql } from './helpers'
import {
  getPricePackages,
  getPublicRaffleByCode,
  getPublicRaffleById,
  getRotationSellers,
  getTenantConfig,
  isRaffleClosed,
  listPublicRaffles,
  pickCurrentRaffle,
  pickOpenRaffle,
  type PublicRaffle,
} from '@/lib/public-data'

afterAll(async () => {
  await sql.end()
})

describe('public-data', () => {
  let t: Awaited<ReturnType<typeof createTenant>>
  let other: Awaited<ReturnType<typeof createTenant>>
  beforeAll(async () => {
    t = await createTenant()
    other = await createTenant()
  })
  afterAll(async () => {
    await t.cleanup()
    await other.cleanup()
  })

  test('getPublicRaffleByCode: sin mayúsculas, exacto y por tenant', async () => {
    const r = await getPublicRaffleByCode(t.tenantId, 't001')
    expect(r?.code).toBe('T001')
    expect(r?.id).toBe(t.raffleId)
    expect(await getPublicRaffleByCode(other.tenantId, 't001').then((x) => x?.id)).toBe(other.raffleId)
    expect(await getPublicRaffleByCode(t.tenantId, 't00%')).toBeNull()
    expect(await getPublicRaffleByCode(t.tenantId, 't00_')).toBeNull()
    expect(await getPublicRaffleByCode(t.tenantId, 'zzz')).toBeNull()
    const [{ id }] = await sql`select gen_random_uuid() as id`
    expect(await getPublicRaffleByCode(id as string, 't001')).toBeNull()
  })

  test('getPublicRaffleById y listPublicRaffles', async () => {
    expect((await getPublicRaffleById(t.tenantId, t.raffleId))?.code).toBe('T001')
    expect(await getPublicRaffleById(other.tenantId, t.raffleId)).toBeNull()
    expect((await listPublicRaffles(t.tenantId)).map((r) => r.code)).toEqual(['T001'])
  })

  test('getPricePackages', async () => {
    expect(await getPricePackages(t.raffleId)).toEqual([
      { qty: 1, total: 59 },
      { qty: 10, total: 590 },
    ])
  })

  test('getRotationSellers', async () => {
    expect(await getRotationSellers(t.tenantId, t.raffleId)).toEqual([
      { name: 'Vendedor 1', phone: '8990000001' },
      { name: 'Vendedor 2', phone: '8990000002' },
    ])
    expect((await getRotationSellers(t.tenantId, null)).length).toBe(2)
    const [s2] = await sql`select id from sellers where tenant_id = ${t.tenantId} and name = 'Vendedor 2'`
    await sql`delete from raffle_sellers where raffle_id = ${t.raffleId} and seller_id <> ${s2.id}`
    expect(await getRotationSellers(t.tenantId, t.raffleId)).toEqual([{ name: 'Vendedor 2', phone: '8990000002' }])
  })

  test('getTenantConfig', async () => {
    const c = await getTenantConfig(t.tenantId)
    expect(c.settings.unpaid_label).toBe('NO PAGADO')
    expect(c.settings).not.toHaveProperty('after_reserve')
    expect(c).not.toHaveProperty('templates')
  })

  test('isRaffleClosed', async () => {
    const base = (await getPublicRaffleById(t.tenantId, t.raffleId)) as PublicRaffle
    const now = new Date('2026-06-15T12:00:00Z')
    expect(isRaffleClosed({ ...base, date_mode: 'DATE', draw_date: '2026-06-14T12:00:00Z' }, now)).toBe(true)
    expect(isRaffleClosed({ ...base, date_mode: 'DATE', draw_date: '2026-06-16T12:00:00Z' }, now)).toBe(false)
    expect(isRaffleClosed({ ...base, date_mode: 'SOLD_OUT', draw_date: '2026-06-14T12:00:00Z', is_active: true }, now)).toBe(false)
    expect(isRaffleClosed({ ...base, is_active: false }, now)).toBe(true)
  })

  test('pickCurrentRaffle: primera abierta; si todas cerradas, la primera; vacío → null', async () => {
    const base = (await getPublicRaffleById(t.tenantId, t.raffleId)) as PublicRaffle
    const now = new Date('2026-06-15T12:00:00Z')
    const closed = { ...base, id: 'a', date_mode: 'DATE' as const, draw_date: '2026-06-14T12:00:00Z' }
    const inactive = { ...base, id: 'b', is_active: false }
    const open = { ...base, id: 'c', date_mode: 'DATE' as const, draw_date: '2026-06-16T12:00:00Z' }
    expect(pickCurrentRaffle([closed, inactive, open], now)?.id).toBe('c')
    expect(pickCurrentRaffle([closed, inactive], now)?.id).toBe('a')
    expect(pickCurrentRaffle([], now)).toBeNull()
    // Portada sin rifa y encabezado: solo una abierta (nunca una cerrada).
    expect(pickOpenRaffle([closed, inactive, open], now)?.id).toBe('c')
    expect(pickOpenRaffle([closed, inactive], now)).toBeNull()
  })
})
