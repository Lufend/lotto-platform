/**
 * Verifica que `reserve_tickets` emita `tickets_changed` por Realtime en `raffle:<id D001>`.
 * Se suscribe con la clave pública (como el navegador), aparta un número libre con service role,
 * espera el evento 10 s e imprime RECIBIDO o NO RECIBIDO. Siempre borra su apartado, su contacto
 * (si no existía) y sus llaves de rate limit.
 * Uso: npx tsx scripts/check-realtime.ts   (lee .env.test; nunca imprime secretos)
 */
import { randomUUID } from 'node:crypto'
import { config } from 'dotenv'
import postgres from 'postgres'
import { createClient } from '@supabase/supabase-js'

config({ path: process.env.DOTENV_CONFIG_PATH ?? '.env.test', quiet: true })

const PHONE = '8990001298'
const IP = 'check-realtime'
const WAIT_MS = 10_000

const env = (k: string) => {
  const v = process.env[k]
  if (!v) throw new Error(`Falta ${k}`)
  return v
}

async function main() {
  const sql = postgres(env('SUPABASE_DB_URL'), { max: 1, onnotice: () => {} })
  const anon = createClient(env('NEXT_PUBLIC_SUPABASE_URL'), env('NEXT_PUBLIC_SUPABASE_ANON_KEY'), {
    auth: { persistSession: false },
  })
  const service = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false },
  })
  let reservationId: string | null = null
  let tenantId: string | null = null
  let contactExisted = true
  try {
    const [row] = await sql`
      select r.id as raffle_id, r.tenant_id from raffles r join tenants t on t.id = r.tenant_id
      where t.slug = 'demo' and r.code = 'D001'`
    if (!row) throw new Error('No existe la rifa D001 (npm run db:seed)')
    tenantId = row.tenant_id as string
    const raffleId = row.raffle_id as string
    const [c] = await sql`select 1 from contacts where tenant_id = ${tenantId} and phone = ${PHONE}`
    contactExisted = Boolean(c)

    let received: unknown = null
    let resolveEvent!: () => void
    const event = new Promise<void>((r) => (resolveEvent = r))
    const channel = anon.channel(`raffle:${raffleId}`).on('broadcast', { event: 'tickets_changed' }, (msg) => {
      received = msg.payload
      resolveEvent()
    })
    const status = await new Promise<string>((resolve) => {
      const t = setTimeout(() => resolve('TIMED_OUT'), WAIT_MS)
      channel.subscribe((s) => {
        if (s === 'SUBSCRIBED' || s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') {
          clearTimeout(t)
          resolve(s)
        }
      })
    })
    console.log('Estado del canal:', status)

    const { data: free, error: randErr } = await service.rpc('random_available', { p_raffle_id: raffleId, p_count: 1, p_sign: 0 })
    if (randErr) throw new Error(`random_available: ${randErr.message}`)
    const number = (free as number[])[0]
    const { data: res, error } = await service.rpc('reserve_tickets', {
      p_payload: {
        tenant_id: tenantId,
        raffle_id: raffleId,
        phone: PHONE,
        name: 'Prueba',
        last_name: 'Realtime',
        state: 'TAMAULIPAS',
        numbers: [number],
        sign: 0,
        source: null,
        idempotency_key: randomUUID(),
      },
      p_client_ip: IP,
    })
    if (error) throw new Error(`reserve_tickets: ${error.message}`)
    reservationId = (res as { reservation_id: string | null }).reservation_id
    console.log('Apartado de prueba:', { number, ok: (res as { ok: number[] }).ok })

    const got = await Promise.race([event.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), WAIT_MS))])
    console.log(got ? 'RECIBIDO' : 'NO RECIBIDO', got ? JSON.stringify(received) : '')
    await anon.removeChannel(channel)
  } finally {
    if (reservationId) await sql`delete from reservations where id = ${reservationId}` // tickets en cascada
    if (tenantId) {
      // por si el apartado quedó sin id (no debería): cualquier boleto del teléfono de prueba
      await sql`
        delete from reservations where tenant_id = ${tenantId}
          and contact_id in (select id from contacts where tenant_id = ${tenantId} and phone = ${PHONE})`
      if (!contactExisted) await sql`delete from contacts where tenant_id = ${tenantId} and phone = ${PHONE}`
      await sql`delete from rate_limits where key in (${'reserve:ip:' + IP}, ${'reserve:phone:' + tenantId + ':' + PHONE})`
      const [left] = await sql`
        select count(*)::int as n from tickets t join contacts c on c.id = t.contact_id
        where c.tenant_id = ${tenantId} and c.phone = ${PHONE}`
      console.log('Boletos de prueba restantes:', left?.n ?? 0)
    }
    await sql.end()
  }
}

main()
  .then(() => process.exit(0))
  .catch((e: unknown) => {
    console.error('Error:', e instanceof Error ? e.message : e)
    process.exit(1)
  })
