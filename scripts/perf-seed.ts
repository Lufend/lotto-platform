/**
 * Datos de rendimiento SOLO para staging (Plan 5, Task 5): cliente propio `perf-<rand>` con rifas grandes.
 * Nunca toca `demo` ni otros clientes: todo se crea y se borra por el id del cliente `perf-*`.
 * Lee SUPABASE_DB_URL de DOTENV_CONFIG_PATH (por defecto .env.test); nunca lo imprime. Solo corre contra el
 * proyecto de staging (lib/ops/staging-guard.ts; `--i-know-this-is-staging` para omitir la guarda).
 *
 * Solo se guardan los boletos NO disponibles (pagados), así que el tamaño depende de lo vendido
 * (medido en staging: ≈ 160–195 B por fila con sus índices; ver docs/perf-2026-10.md). Revisa `size` antes de
 * sembrar: el plan gratis de Supabase tiene 500 MB. Tras `down` el espacio queda libre dentro de `tickets`
 * (se reutiliza) pero no se devuelve al disco sin VACUUM FULL.
 *
 * Uso (npx tsx scripts/perf-seed.ts <comando> ...):
 *   size                                     tamaño de la BD y de `tickets` (solo lectura)
 *   up [--total 1000000] [--sold 0.70] [--code D1M] [--digits 7] [--tenant <uuid>]
 *                                            crea el cliente (o usa --tenant) y una rifa con `sold` vendido
 *   resell --tenant <uuid> --code D1M --sold 0.85
 *                                            sube lo vendido de una rifa existente (solo agrega boletos)
 *   down --tenant <uuid>  (o --down)         borra los boletos por lotes y luego el cliente (cascada)
 *
 * Inserta y borra en lotes de 50 000 números (cada lote en su propia transacción) para no sostener
 * bloqueos largos ni topar con tiempos límite del pooler compartido.
 */
import { randomBytes } from 'node:crypto'
import { config } from 'dotenv'
import postgres from 'postgres'
import { assertStaging } from '../lib/ops/staging-guard'

config({ path: process.env.DOTENV_CONFIG_PATH ?? '.env.test', quiet: true })

const BATCH = 50_000
const CONTACTS = 1_000

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}

function uuidArg(name: string): string {
  const v = arg(name)
  if (!v || !/^[0-9a-f-]{36}$/i.test(v)) throw new Error(`${name} debe ser un uuid`)
  return v
}

function fractionArg(def: number): number {
  const v = Number(arg('--sold') ?? def)
  if (!(v >= 0 && v <= 1)) throw new Error('--sold debe estar en [0, 1]')
  return v
}

const url = process.env.SUPABASE_DB_URL
if (!url) {
  console.error('Falta SUPABASE_DB_URL')
  process.exit(1)
}
try {
  assertStaging(url, process.env.SUPABASE_URL)
} catch (err) {
  console.error((err as Error).message)
  process.exit(1)
}
const sql = postgres(url, { max: 1, onnotice: () => {} })

async function size() {
  const [r] = await sql<{ db: string; tickets: string; rows: string }[]>`
    select pg_size_pretty(pg_database_size(current_database())) as db,
           pg_size_pretty(pg_total_relation_size('tickets')) as tickets,
           (select count(*) from tickets)::text as rows`
  console.log(`BD ${r.db} · tickets ${r.tickets} (${r.rows} filas)`)
}

/** El cliente debe existir y ser `perf-*` (nunca demo ni otros). */
async function perfTenant(id: string): Promise<{ id: string; slug: string }> {
  const [t] = await sql<{ id: string; slug: string }[]>`select id, slug from tenants where id = ${id}`
  if (!t) throw new Error('No existe el cliente')
  if (!t.slug.startsWith('perf-')) throw new Error(`No es un cliente de rendimiento: ${t.slug}`)
  return t
}

async function raffleOf(tenantId: string, code: string) {
  const [r] = await sql<{ id: string; total_tickets: number; start_from: number }[]>`
    select id, total_tickets, start_from from raffles where tenant_id = ${tenantId} and code = ${code}`
  if (!r) throw new Error(`No existe la rifa ${code} en el cliente`)
  return r
}

/**
 * Agrega boletos pagados al azar con probabilidad `p` sobre los números aún libres, por lotes.
 * Cada número se asigna a uno de los CONTACTS apartados (contacto/apartado por número % CONTACTS).
 */
async function sell(tenantId: string, raffle: { id: string; total_tickets: number; start_from: number }, p: number) {
  const from = raffle.start_from
  const to = raffle.start_from + raffle.total_tickets - 1
  let added = 0
  for (let a = from; a <= to; a += BATCH) {
    const b = Math.min(a + BATCH - 1, to)
    const res = await sql`
      insert into tickets(raffle_id, sign, number, tenant_id, reservation_id, contact_id, status, paid_at)
      select ${raffle.id}, 0, g.n, ${tenantId}, r.id, r.contact_id, 'paid', now()
      from generate_series(${a}::int, ${b}::int) as g(n)
      join (select id, contact_id, (row_number() over (order by id) - 1)::int as k
            from reservations where raffle_id = ${raffle.id}) r on r.k = g.n % ${CONTACTS}
      where random() < ${p}
      on conflict do nothing`
    added += res.count
    process.stdout.write(`\r  ${b - from + 1}/${raffle.total_tickets} números · +${added} boletos`)
  }
  process.stdout.write('\n')
  await sql`analyze tickets`
  return added
}

async function soldCount(raffleId: string): Promise<number> {
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from tickets where raffle_id = ${raffleId}`
  return n
}

async function up() {
  const total = Number(arg('--total') ?? 1_000_000)
  if (!Number.isInteger(total) || total < 1 || total > 1_000_000) throw new Error('--total debe estar en 1–1 000 000')
  const sold = fractionArg(0.7)
  const code = arg('--code') ?? 'D1M'
  // start_from 1 → el último número es `total`; --digits permite más (p. ej. 7 como D1M).
  const digits = Math.max(String(total).length, Number(arg('--digits') ?? 0))
  const existing = arg('--tenant')

  const tenant = existing
    ? await perfTenant(uuidArg('--tenant'))
    : (
        await sql<{ id: string; slug: string }[]>`
          insert into tenants(slug, name) values (${`perf-${randomBytes(4).toString('hex')}`}, 'Rendimiento (staging)')
          returning id, slug`
      )[0]
  console.log(`cliente ${tenant.slug} ${tenant.id}`)

  const raffleId = await sql.begin(async (tx) => {
    const [r] = await tx<{ id: string }[]>`
      insert into raffles(tenant_id, code, name, title, total_tickets, digits, start_from, draw_date, date_mode,
                          is_active, is_ready_for_sale, opportunity_type, reservation_minutes, show_taken)
      values (${tenant.id}, ${code}, ${code}, ${`Rifa ${code} (rendimiento)`}, ${total}, ${digits}, 1,
              now() + interval '30 days', 'DATE', true, true, 'direct', 720, true)
      returning id`
    await tx`insert into raffle_price_packages(tenant_id, raffle_id, qty, total) values (${tenant.id}, ${r.id}, 1, 59)`
    // Contactos del cliente (compartidos entre rifas) y un apartado por contacto en esta rifa.
    await tx`
      insert into contacts(tenant_id, phone, name, last_name, state)
      select ${tenant.id}, '899' || lpad(k::text, 7, '0'), 'COMPRADOR ' || k, 'RENDIMIENTO', 'TAMAULIPAS'
      from generate_series(0, ${CONTACTS - 1}) as k
      on conflict (tenant_id, phone) do nothing`
    await tx`
      insert into reservations(tenant_id, raffle_id, contact_id, idempotency_key, total, folio, source)
      select ${tenant.id}, ${r.id}, c.id, gen_random_uuid(), 0, 'PERF' || row_number() over (order by c.phone), 'n'
      from contacts c where c.tenant_id = ${tenant.id}`
    return r.id
  })
  const raffle = await raffleOf(tenant.id, code)
  console.log(`rifa ${code} ${raffleId}: ${total} boletos, vendiendo ${(sold * 100).toFixed(1)} %`)
  await sell(tenant.id, raffle, sold)
  console.log(`vendidos ${await soldCount(raffle.id)} de ${total}`)
  await size()
}

async function resell() {
  const tenant = await perfTenant(uuidArg('--tenant'))
  const code = arg('--code') ?? 'D1M'
  const target = fractionArg(0.85)
  const raffle = await raffleOf(tenant.id, code)
  const current = (await soldCount(raffle.id)) / raffle.total_tickets
  if (target <= current) {
    console.log(`ya vendido ${(current * 100).toFixed(2)} % ≥ ${(target * 100).toFixed(2)} %`)
    return
  }
  // Probabilidad sobre los libres para llegar a `target` en promedio.
  await sell(tenant.id, raffle, (target - current) / (1 - current))
  console.log(`vendidos ${await soldCount(raffle.id)} de ${raffle.total_tickets}`)
  await size()
}

async function down() {
  const tenant = await perfTenant(uuidArg('--tenant'))
  const raffles = await sql<{ id: string; code: string; total_tickets: number; start_from: number }[]>`
    select id, code, total_tickets, start_from from raffles where tenant_id = ${tenant.id}`
  for (const r of raffles) {
    let removed = 0
    for (let a = r.start_from; a < r.start_from + r.total_tickets; a += BATCH) {
      const res = await sql`
        delete from tickets where tenant_id = ${tenant.id} and raffle_id = ${r.id}
          and number >= ${a} and number < ${a + BATCH}`
      removed += res.count
      process.stdout.write(`\r  ${r.code}: -${removed} boletos`)
    }
    process.stdout.write('\n')
  }
  await sql`delete from tenants where id = ${tenant.id} and slug like 'perf-%'`
  console.log(`cliente ${tenant.slug} borrado`)
  await sql`vacuum (analyze) tickets`
  await size()
}

async function main() {
  const cmd = process.argv.includes('--down') ? 'down' : process.argv[2]
  if (cmd === 'size') await size()
  else if (cmd === 'up') await up()
  else if (cmd === 'resell') await resell()
  else if (cmd === 'down') await down()
  else throw new Error('Comando: size | up | resell | down')
}

main()
  .catch((err) => {
    console.error((err as Error).message)
    process.exitCode = 1
  })
  .finally(() => sql.end())
