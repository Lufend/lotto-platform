import { randomBytes } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { config } from 'dotenv'
import postgres from 'postgres'

config({ path: '.env.test', quiet: true })

/*
 * Acceso a la BD de staging desde las specs (nunca se imprimen las credenciales).
 *
 * Una sola conexión por worker de Playwright, compartida por todas las specs que corren en él: se abre en
 * la primera consulta (no al cargar el módulo) y se cierra sola tras unos segundos sin uso, así que ninguna
 * spec la cierra (`sql.end()` rompería a la siguiente spec del mismo worker). Con 5 workers son ≤ 5
 * conexiones al pooler de sesión (límite 15 clientes).
 *
 * Dentro de `sql.begin(async (tx) => …)` usa solo `tx`: con una conexión, usar `sql` ahí se bloquearía.
 */
export const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1, idle_timeout: 5, onnotice: () => {} })

/** Compatibilidad con las specs de plataforma: ejecuta `fn` con la conexión del worker. */
export async function withSql<T>(fn: (db: postgres.Sql) => Promise<T>): Promise<T> {
  return fn(sql)
}

/** Cliente de Supabase con service role (Auth admin y Storage; solo en las pruebas). */
export function serviceClient() {
  return createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
}

/** Id del cliente `demo` (el del usuario: solo se tocan filas propias de cada spec). */
export async function demoTenantId(): Promise<string> {
  const [t] = await sql<{ id: string }[]>`select id from tenants where slug = 'demo'`
  if (!t) throw new Error('No existe el cliente demo (npm run db:seed)')
  return t.id
}

export type RaffleRange = { id: string; start_from: number; total_tickets: number }

/**
 * `k` números libres al azar (signo 0) de una rifa, ordenados. Al azar entre todos los libres para no
 * chocar con lo que otras specs apartan en paralelo en la misma rifa.
 */
export async function freeNumbers(raffle: RaffleRange, k: number): Promise<number[]> {
  const rows = await sql<{ n: number }[]>`
    select n from generate_series(${raffle.start_from}::int, ${raffle.start_from + raffle.total_tickets - 1}::int) n
    where not exists (select 1 from tickets t where t.raffle_id = ${raffle.id} and t.sign = 0 and t.number = n)
    order by random() limit ${k}`
  if (rows.length < k) throw new Error(`La rifa no tiene ${k} números libres`)
  return rows.map((r) => r.n).sort((a, b) => a - b)
}

/** Slug nuevo para un cliente de prueba (`e2e-<rand>`; `deleteTestTenant` exige el prefijo). */
export const newTestSlug = () => `e2e-${randomBytes(4).toString('hex')}`

/** Sitio de un cliente de prueba en dev (`<slug>.localhost` resuelve al cliente sin fila de dominio). */
export const siteUrl = (slug: string) => `http://${slug}.localhost:3000`

/**
 * Cliente de prueba propio `e2e-<rand>` para specs que necesitan datos que no deben verse en `demo`
 * (varias rifas activas, rifa con signo…). Bórralo con `deleteTestTenant` (platform-helpers).
 */
export async function createSiteTenant(name: string, slug = newTestSlug()): Promise<{ id: string; slug: string; site: string }> {
  const [t] = await sql<{ id: string }[]>`insert into tenants(slug, name) values (${slug}, ${name}) returning id`
  return { id: t.id, slug, site: siteUrl(slug) }
}
