import postgres from 'postgres'
import { randomUUID } from 'node:crypto'

/** Cliente postgres compartido (pooler de sesión de Supabase; max 10 por límite del pooler). */
export const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 10, onnotice: () => {} })

/** Tipo de la transacción pasada a asUser/asAnon. */
export type Tx = postgres.TransactionSql

/**
 * Crea un tenant aleatorio (dominio `<slug>.test`) con rifa T001 (1000 boletos,
 * 5 dígitos, start_from 1), paquetes de precio S245 (1 boleto = 59, 10 boletos = 590), 2 vendedores en rotación y
 * reservation_minutes 60. `cleanup()` borra el tenant (cascade).
 */
export async function createTenant(opts: { name?: string; slug?: string; startFrom?: number; totalTickets?: number; digits?: number } = {}): Promise<{
  tenantId: string
  raffleId: string
  cleanup(): Promise<void>
}> {
  const slug = opts.slug ?? `t${randomUUID().replace(/-/g, '').slice(0, 12)}`
  const [t] = await sql`insert into tenants(slug, name) values (${slug}, ${opts.name ?? 'Test ' + slug}) returning id`
  const tenantId = t.id as string
  await sql`insert into tenant_domains(tenant_id, domain, is_primary, verified_at)
    values (${tenantId}, ${slug + '.test'}, true, now())`
  const [r] = await sql`insert into raffles(tenant_id, code, name, title, total_tickets, digits, start_from,
      date_mode, is_active, is_ready_for_sale, opportunity_type, reservation_minutes)
    values (${tenantId}, 'T001', 'T001', 'Rifa de prueba', ${opts.totalTickets ?? 1000}, ${opts.digits ?? 5}, ${opts.startFrom ?? 1}, 'SOLD_OUT', true, true, 'direct', 60)
    returning id`
  const raffleId = r.id as string
  await sql`insert into raffle_price_packages(tenant_id, raffle_id, qty, total)
    values (${tenantId}, ${raffleId}, 1, 59), (${tenantId}, ${raffleId}, 10, 590)`
  const sellers = await sql`insert into sellers(tenant_id, name, phone, in_rotation, sort_order)
    values (${tenantId}, 'Vendedor 1', '8990000001', true, 1), (${tenantId}, 'Vendedor 2', '8990000002', true, 2)
    returning id`
  for (const s of sellers) {
    await sql`insert into raffle_sellers(tenant_id, raffle_id, seller_id) values (${tenantId}, ${raffleId}, ${s.id})`
  }
  return {
    tenantId,
    raffleId,
    cleanup: async () => {
      await sql`delete from tenants where id = ${tenantId}`
    },
  }
}

/**
 * Crea un usuario en auth.users (email `test+<uuid>@example.test`).
 * `cleanup()` lo borra (y su fila en members por cascade).
 */
export async function createUser(): Promise<{ id: string; cleanup(): Promise<void> }> {
  const id = randomUUID()
  await sql`insert into auth.users(id, instance_id, aud, role, email)
    values (${id}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
            ${`test+${id}@example.test`})`
  return {
    id,
    cleanup: async () => {
      await sql`delete from auth.users where id = ${id}`
    },
  }
}

/** Ejecuta `fn` en una transacción con rol `authenticated` y JWT sub = userId (se hace rollback al final). */
export async function asUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return runAs('authenticated', JSON.stringify({ sub: userId, role: 'authenticated' }), fn)
}

/** Ejecuta `fn` en una transacción con rol `anon` (se hace rollback al final). */
export async function asAnon<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return runAs('anon', JSON.stringify({ role: 'anon' }), fn)
}

class Rollback extends Error {}

async function runAs<T>(role: string, claims: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  let result!: T
  try {
    await sql.begin(async (tx) => {
      await tx.unsafe(`set local role ${role}`)
      await tx`select set_config('request.jwt.claims', ${claims}, true)`
      result = await fn(tx)
      throw new Rollback()
    })
  } catch (e) {
    if (!(e instanceof Rollback)) throw e
  }
  return result
}

/** Cubeta de ventana fija actual, como la calcula `hit_rate_limit` (`date_bin(ventana, now(), epoch)`). */
async function rateWindow(window: string): Promise<string> {
  const [{ w }] = await sql`select date_bin(${window}::interval, now(), timestamptz 'epoch')::text as w`
  return w as string
}

/**
 * Prueba un límite de ventana fija sin depender del reloj y de forma exacta. `attempt(n)` prepara una llave
 * nueva (IP, teléfono…) y devuelve la llamada `call(i)`; se hacen hasta `limit + 1` llamadas y se para en el
 * primer `rate_limited` (cualquier otro error se relanza). Se anota la cubeta antes y después: si no cambió,
 * todas las llamadas cayeron en la misma ventana y el resultado es exacto (`ok === limit` y luego el
 * rechazo). Si la serie cruzó de ventana, se repite UNA vez con otra llave (ya al inicio de una ventana
 * nueva, así que no vuelve a cruzar: la serie dura segundos y la ventana ≥ 1 min). Devuelve `ok`, el
 * mensaje del rechazo (null si no llegó: el límite sería mayor) y cuántos intentos hizo.
 */
export async function untilRateLimited(
  limit: number,
  window: '1 minute' | '10 minutes',
  attempt: (n: number) => Promise<(i: number) => Promise<unknown>> | ((i: number) => Promise<unknown>),
): Promise<{ ok: number; error: string | null; attempts: number }> {
  for (let n = 0; n < 2; n++) {
    const call = await attempt(n)
    const before = await rateWindow(window)
    let ok = 0
    let error: string | null = null
    for (let i = 0; i < limit + 1; i++) {
      try {
        await call(i)
        ok++
      } catch (e) {
        const message = (e as Error).message ?? String(e)
        if (!/rate_limited/.test(message)) throw e
        error = message
        break
      }
    }
    if ((await rateWindow(window)) === before) return { ok, error, attempts: n + 1 }
  }
  throw new Error('La serie cruzó de ventana dos veces seguidas: no se puede medir el límite exacto')
}
