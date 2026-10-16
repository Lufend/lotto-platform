import { afterEach, beforeEach, expect, test, vi } from 'vitest'
// Caché de getTenantSite (lib/tenant-resolver.ts): 60 s, refresco antes de un 404 limitado a una vez
// cada 5 s por cliente y peticiones simultáneas compartidas. La base se simula.
const calls: string[] = []
let codes = ['D001']
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    from: (table: string) => ({
      select: () => ({
        eq: (_c: string, id: string) => {
          if (table === 'public_raffles') {
            calls.push(`raffles:${id}`)
            return Promise.resolve({ data: codes.map((code) => ({ code })), error: null })
          }
          return {
            maybeSingle: () => Promise.resolve({ data: { settings: { roulette_public: true, source_aliases_enabled: 'yes' } }, error: null }),
          }
        },
      }),
    }),
  }),
}))

const { getTenantSite, clearTenantResolverCache, SITE_REFRESH_MIN_MS, SITE_TTL_MS } = await import('@/lib/tenant-resolver')

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-10-16T12:00:00Z') })
  clearTenantResolverCache()
  calls.length = 0
  codes = ['D001']
})
afterEach(() => vi.useRealTimers())

test('lee códigos en minúsculas y flags (solo true estricto)', async () => {
  const s = await getTenantSite('t1')
  expect([...s.codes]).toEqual(['d001'])
  expect(s.roulettePublic).toBe(true)
  expect(s.sourceAliasesEnabled).toBe(false)
})

test('caché 60 s por cliente', async () => {
  await getTenantSite('t1')
  await getTenantSite('t1')
  await getTenantSite('t2')
  expect(calls).toEqual(['raffles:t1', 'raffles:t2'])
  vi.advanceTimersByTime(SITE_TTL_MS)
  await getTenantSite('t1')
  expect(calls).toEqual(['raffles:t1', 'raffles:t2', 'raffles:t1'])
})

test('refresco antes de 404: a lo más una vez cada 5 s', async () => {
  await getTenantSite('t1')
  codes = ['D001', 'NUEVA']
  // Recién leído: el refresco no consulta (barrido de códigos al azar).
  expect((await getTenantSite('t1', SITE_REFRESH_MIN_MS)).codes.has('nueva')).toBe(false)
  vi.advanceTimersByTime(SITE_REFRESH_MIN_MS)
  expect((await getTenantSite('t1', SITE_REFRESH_MIN_MS)).codes.has('nueva')).toBe(true)
  for (let i = 0; i < 20; i++) await getTenantSite('t1', SITE_REFRESH_MIN_MS)
  expect(calls).toEqual(['raffles:t1', 'raffles:t1'])
})

test('peticiones simultáneas comparten una sola consulta', async () => {
  await Promise.all([getTenantSite('t1'), getTenantSite('t1'), getTenantSite('t1', SITE_REFRESH_MIN_MS)])
  expect(calls).toEqual(['raffles:t1'])
})

test('vaciar la caché descarta una consulta que empezó antes', async () => {
  const before = getTenantSite('t1')
  clearTenantResolverCache()
  codes = ['D001', 'NUEVA']
  await before
  expect((await getTenantSite('t1')).codes.has('nueva')).toBe(true)
  expect(calls).toEqual(['raffles:t1', 'raffles:t1'])
})
