import { createHash, randomBytes } from 'node:crypto'
import type { TestInfo } from '@playwright/test'
import { sql } from './db'

/*
 * IP de cliente propia por prueba (`x-forwarded-for`, que `clientIp` toma como IP del visitante). Sin esto
 * todas las specs comparten los cubos `*:ip:unknown` (reserve 10/min, read 120/min, sondeo 600/min por rifa, lookup 30/min, proof 20/10 min) y una
 * corrida completa llega al 429 según el minuto en que caiga. La IP sale de la spec, el título, el reintento
 * y un valor aleatorio del proceso: única entre specs, entre pruebas y entre corridas seguidas.
 */
const RUN = randomBytes(8).toString('hex')

/** Llaves de límite por IP (supabase/migrations: reserve, lookup, read, proof; el sondeo `read:poll:<ip>:<rifa>` aparte). */
const IP_KEYS = ['reserve:ip:', 'lookup:ip:', 'read:ip:', 'proof:ip:']

/** IP de prueba (rango privado 10/8) para `spec` y la prueba actual. */
export function testIp(spec: string, info?: Pick<TestInfo, 'titlePath' | 'retry' | 'repeatEachIndex'>): string {
  const seed = [RUN, spec, ...(info?.titlePath ?? []), info?.retry ?? 0, info?.repeatEachIndex ?? 0].join('|')
  const h = createHash('sha256').update(seed).digest()
  return `10.${h[0]}.${h[1]}.${(h[2] % 254) + 1}`
}

/** Borra los contadores de límite de esa IP (también los purga el job diario). */
export async function clearIpLimits(ip: string): Promise<void> {
  await sql`delete from rate_limits where key = any(${IP_KEYS.map((p) => p + ip)}) or key like ${'read:poll:' + ip + ':%'}`
}

/**
 * Para `test.use(withTestIp('lista'))`: cada prueba de la spec manda su propia IP en todas las peticiones
 * de `page` y `request` (navegación, fetch, API), y al terminar se borran sus contadores.
 */
export function withTestIp(spec: string) {
  return {
    // Fixture de Playwright: el primer argumento (dependencias) debe ir desestructurado.
    extraHTTPHeaders: async ({}, provide: (h: Record<string, string>) => Promise<void>, info: TestInfo) => {
      const ip = testIp(spec, info)
      await provide({ 'x-forwarded-for': ip })
      await clearIpLimits(ip)
    },
  }
}
