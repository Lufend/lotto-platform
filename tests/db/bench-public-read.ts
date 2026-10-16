// Benchmark manual (no es test de vitest). Uso:
//   set -a; source .env.test; set +a; npx tsx tests/db/bench-public-read.ts
import { randomUUID } from 'node:crypto'
import { createTenant, sql } from './helpers'

type Row = { name: string; min: number; median: number }
const rows: Row[] = []

async function time(name: string, fn: () => Promise<unknown>, runs = 3) {
  const ts: number[] = []
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now()
    await fn()
    ts.push(performance.now() - t0)
  }
  ts.sort((a, b) => a - b)
  rows.push({ name, min: ts[0], median: ts[Math.floor(ts.length / 2)] })
}

async function fill(tenantId: string, raffleId: string, start: number, total: number, count: number) {
  const [c] = await sql`insert into contacts(tenant_id, phone) values (${tenantId}, ${'899' + String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}) returning id`
  const [r] = await sql`insert into reservations(tenant_id, raffle_id, contact_id, idempotency_key)
    values (${tenantId}, ${raffleId}, ${c.id}, ${randomUUID()}) returning id`
  // permutación pseudoaleatoria distinta: (i * coprimo) mod total, en lotes para no exceder statement_timeout
  const chunk = 100_000
  for (let from = 0; from < count; from += chunk) {
    const to = Math.min(from + chunk, count)
    await sql`insert into tickets(raffle_id, sign, number, tenant_id, reservation_id, contact_id, status)
      select ${raffleId}, 0, ${start} + ((g.i::bigint * 7919) % ${total})::int, ${tenantId}, ${r.id}, ${c.id}, 'reserved'
      from generate_series(${from}, ${to} - 1) as g(i)
      on conflict do nothing`
  }
}

async function main() {
  const big = await createTenant({ totalTickets: 1_000_000, digits: 7 })
  const small = await createTenant({ totalTickets: 100_000, digits: 6 })
  try {
    await fill(big.tenantId, big.raffleId, 1, 1_000_000, 100_000)
    await time('bitmap 1M, 100k taken', () => sql`select get_taken_bitmap(${big.raffleId})`)
    await time("search contains '7' 1M", () => sql`select search_numbers(${big.raffleId}, 'contains', '7')`)
    await time('search exact 1M', () => sql`select search_numbers(${big.raffleId}, 'exact', '123456')`)
    await time('random 1000, 1M/100k taken', () => sql`select random_available(${big.raffleId}, 1000)`)

    await fill(big.tenantId, big.raffleId, 1, 1_000_000, 600_000)
    await time('random 1000, 1M/~60% taken', () => sql`select random_available(${big.raffleId}, 1000)`)
    await fill(big.tenantId, big.raffleId, 1, 1_000_000, 999_500) // deja ~500 libres
    const [{ n }] = await sql`select count(*)::int as n from tickets where raffle_id = ${big.raffleId}`
    console.log('taken tras llenar:', n)
    await time('random 1000, ~500 left (fallback)', () => sql`select random_available(${big.raffleId}, 1000)`)

    await fill(small.tenantId, small.raffleId, 1, 100_000, 20_000)
    await time('bitmap 100k, 20k taken', () => sql`select get_taken_bitmap(${small.raffleId})`)

    console.log('\n' + 'caso'.padEnd(40) + 'min ms'.padStart(10) + 'median ms'.padStart(12))
    for (const r of rows) console.log(r.name.padEnd(40) + r.min.toFixed(0).padStart(10) + r.median.toFixed(0).padStart(12))
  } finally {
    await big.cleanup()
    await small.cleanup()
    await sql.end()
  }
}
main().catch((e) => { console.error(e); process.exit(1) })
