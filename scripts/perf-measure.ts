/**
 * Mide `random_available` en staging (Plan 5, Task 5) sobre una rifa del cliente `perf-*` de
 * `scripts/perf-seed.ts`. Llama la función directo por SQL (sin el límite por IP de la API) y reporta p50/p95 del
 * tiempo de ida y vuelta, y el mismo restando la mediana de `select 1` (≈ tiempo en el servidor).
 * Lee SUPABASE_DB_URL de DOTENV_CONFIG_PATH (por defecto .env.test); nunca lo imprime. Solo corre contra el
 * proyecto de staging (lib/ops/staging-guard.ts; `--i-know-this-is-staging` para omitir la guarda).
 *
 * Uso: npx tsx scripts/perf-measure.ts --raffle <uuid> [--counts 10,100,1000] [--calls 20]
 */
import { config } from 'dotenv'
import postgres from 'postgres'
import { assertStaging } from '../lib/ops/staging-guard'

config({ path: process.env.DOTENV_CONFIG_PATH ?? '.env.test', quiet: true })

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]
}

async function main() {
  const raffleId = arg('--raffle') ?? ''
  if (!/^[0-9a-f-]{36}$/i.test(raffleId)) throw new Error('--raffle debe ser un uuid')
  const counts = (arg('--counts') ?? '10,100,1000').split(',').map(Number)
  const calls = Number(arg('--calls') ?? 20)
  const url = process.env.SUPABASE_DB_URL
  if (!url) throw new Error('Falta SUPABASE_DB_URL')
  assertStaging(url, process.env.SUPABASE_URL)
  const sql = postgres(url, { max: 1, onnotice: () => {} })
  try {
    const [r] = await sql<{ slug: string; total: number; sold: number }[]>`
      select t.slug, r.total_tickets as total, (select count(*)::int from tickets where raffle_id = r.id) as sold
      from raffles r join tenants t on t.id = r.tenant_id where r.id = ${raffleId}`
    if (!r) throw new Error('No existe la rifa')
    if (!r.slug.startsWith('perf-')) throw new Error(`No es un cliente de rendimiento: ${r.slug}`)
    console.log(`rifa de ${r.total} boletos, ${((r.sold / r.total) * 100).toFixed(2)} % vendido`)

    const base: number[] = []
    for (let i = 0; i < calls; i++) {
      const t0 = performance.now()
      await sql`select 1`
      base.push(performance.now() - t0)
    }
    const rtt = pct(base, 50)
    console.log(`select 1: p50 ${rtt.toFixed(0)} ms`)

    for (const count of counts) {
      const ms: number[] = []
      for (let i = 0; i < calls + 1; i++) {
        const t0 = performance.now()
        const [{ n }] = await sql<{ n: number }[]>`
          select coalesce(cardinality(random_available(${raffleId}, ${count}, 0)), 0) as n`
        const dt = performance.now() - t0
        if (n !== Math.min(count, r.total - r.sold)) throw new Error(`devolvió ${n} de ${count}`)
        if (i > 0) ms.push(dt) // la primera calienta caché y plan
      }
      const p50 = pct(ms, 50)
      const p95 = pct(ms, 95)
      console.log(
        `count ${String(count).padStart(4)}: p50 ${p50.toFixed(0)} ms · p95 ${p95.toFixed(0)} ms ` +
          `(servidor ≈ p50 ${Math.max(0, p50 - rtt).toFixed(0)} · p95 ${Math.max(0, p95 - rtt).toFixed(0)} ms)`,
      )
    }
  } finally {
    await sql.end()
  }
}

main().catch((err) => {
  console.error((err as Error).message)
  process.exitCode = 1
})
