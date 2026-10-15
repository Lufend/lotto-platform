import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createTenant, sql } from './helpers'
import { handleReserve } from '@/lib/api/reserve'

afterAll(async () => {
  await sql.end()
})

let ipSeq = 0
const ip = () => `10.78.${Math.floor(Math.random() * 250)}.${(ipSeq++ % 250) + 1}`
const phone = () => '77' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0')

type Body = {
  raffleId: string; phone: string; name: string; lastName: string; state: string
  numbers: number[]; sign: number | null; source: 't' | 'f' | 'n' | 'v' | null; idempotencyKey: string
}

const req = (tenantId: string | null, body: unknown, forwarded = ip()) =>
  new Request('http://demo.test/api/reserve', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': forwarded,
      ...(tenantId ? { 'x-tenant-id': tenantId } : {}),
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

describe('API de apartado', () => {
  type T = Awaited<ReturnType<typeof createTenant>>
  const created: T[] = []
  const tenant = async () => {
    const t = await createTenant()
    created.push(t)
    return t
  }
  let t: T
  const body = (over: Partial<Body> = {}): Body => ({
    raffleId: t.raffleId, phone: phone(), name: 'Ana', lastName: 'López', state: 'Tamaulipas',
    numbers: [10, 11], sign: null, source: null, idempotencyKey: crypto.randomUUID(), ...over,
  })

  beforeAll(async () => {
    t = await tenant()
  })
  afterAll(async () => {
    for (const c of created) await c.cleanup()
  })

  test('aparta [10,11] → 200 con link de WhatsApp', async () => {
    const res = await handleReserve(req(t.tenantId, body()))
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const { result, next } = await res.json()
    expect(result.ok).toEqual([10, 11])
    expect(result.total).toBe(118)
    expect(next.kind).toBe('whatsapp')
    expect(next.url).toMatch(/^https:\/\/api\.whatsapp\.com\/send\?phone=521899000000[12]&text=/)
    const text = decodeURIComponent(next.url)
    expect(text).toContain('*2 BOLETOS APARTADOS:*')
    expect(text).toContain('*00010*')
    expect(text).toContain('ANA LÓPEZ')
    expect(text).toContain('https://demo.test/pagos')
  })

  test("teléfono '+52 899 123 4567' se normaliza y el nombre va en mayúsculas", async () => {
    const res = await handleReserve(req(t.tenantId, body({ phone: '+52 899 123 4567', numbers: [30] })))
    expect(res.status).toBe(200)
    const rows = await sql`select phone, name, last_name from contacts where tenant_id = ${t.tenantId} and phone = '8991234567'`
    expect(rows).toHaveLength(1)
    expect(rows[0].name).toBe('ANA')
    expect(rows[0].last_name).toBe('LÓPEZ')
  })

  test('misma idempotencyKey dos veces → mismo reservation_id', async () => {
    const b = body({ numbers: [40, 41] })
    const mine = ip()
    const a = await (await handleReserve(req(t.tenantId, b, mine))).json()
    const c = await (await handleReserve(req(t.tenantId, b, mine))).json()
    expect(a.result.reservation_id).toBeTruthy()
    expect(c.result.reservation_id).toBe(a.result.reservation_id)
  })

  test('número ya tomado con replace_taken_numbers → reemplazado y en el mensaje', async () => {
    const r = await tenant()
    await sql`update tenants set settings = settings || ${sql.json({ replace_taken_numbers: true })} where id = ${r.tenantId}`
    const first = await handleReserve(req(r.tenantId, body({ raffleId: r.raffleId, numbers: [50] })))
    expect(first.status).toBe(200)
    const res = await handleReserve(req(r.tenantId, body({ raffleId: r.raffleId, numbers: [50] })))
    expect(res.status).toBe(200)
    const { result, next } = await res.json()
    expect(result.replaced).toHaveLength(1)
    expect(result.replaced[0].original).toBe(50)
    expect(decodeURIComponent(next.url)).toContain('reemplazado por')
  })

  test('sin reemplazo y número ya tomado → 200, next null, sin folio', async () => {
    const r = await tenant()
    await sql`update tenants set settings = settings || ${sql.json({ replace_taken_numbers: false })} where id = ${r.tenantId}`
    expect((await handleReserve(req(r.tenantId, body({ raffleId: r.raffleId, numbers: [60] })))).status).toBe(200)
    const res = await handleReserve(req(r.tenantId, body({ raffleId: r.raffleId, numbers: [60] })))
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const { result, next } = await res.json()
    expect(next).toBeNull()
    expect(result.rejected).toContain(60)
    expect(result.ok).toEqual([])
    expect(result.folio).toBeNull()
  })

  test("after_reserve 'thank_you' → redirect a gracias con folio", async () => {
    const r = await tenant()
    await sql`update tenants set settings = settings || ${sql.json({ after_reserve: 'thank_you' })} where id = ${r.tenantId}`
    const res = await handleReserve(req(r.tenantId, body({ raffleId: r.raffleId })))
    expect(res.status).toBe(200)
    const { result, next } = await res.json()
    expect(next).toEqual({ kind: 'redirect', url: `/T001-gracias?folio=${encodeURIComponent(result.folio)}` })
  })

  test("after_reserve 'ticket' → redirect a boleto con el primer número", async () => {
    const r = await tenant()
    await sql`update tenants set settings = settings || ${sql.json({ after_reserve: 'ticket' })} where id = ${r.tenantId}`
    const res = await handleReserve(req(r.tenantId, body({ raffleId: r.raffleId, numbers: [7, 3] })))
    const { result, next } = await res.json()
    expect(result.ok).toEqual([3, 7]) // la RPC devuelve `ok` ordenado
    expect(next).toEqual({ kind: 'redirect', url: '/T001-boleto?n=3' })
  })

  test('rifa gratis sin free_redirect_whatsapp → redirect a boleto', async () => {
    const r = await tenant()
    await sql`update raffles set is_free = true, free_redirect_whatsapp = false where id = ${r.raffleId}`
    const res = await handleReserve(req(r.tenantId, body({ raffleId: r.raffleId, numbers: [12] })))
    expect(res.status).toBe(200)
    expect((await res.json()).next).toEqual({ kind: 'redirect', url: '/T001-boleto?n=12' })
  })

  test('zona horaria inválida en settings → igual 200, sin fecha', async () => {
    const r = await tenant()
    await sql`update tenants set settings = settings || ${sql.json({ reservation_date_timezone: 'Invalid/Zone' })} where id = ${r.tenantId}`
    const res = await handleReserve(req(r.tenantId, body({ raffleId: r.raffleId, numbers: [5] })))
    expect(res.status).toBe(200)
    expect((await res.json()).next.kind).toBe('whatsapp')
  })

  test('zona horaria válida → el mensaje lleva la fecha', async () => {
    const r = await tenant()
    await sql`update tenants set settings = settings || ${sql.json({ reservation_date_timezone: 'America/Mexico_City' })} where id = ${r.tenantId}`
    const res = await handleReserve(req(r.tenantId, body({ raffleId: r.raffleId, numbers: [6] })))
    expect(decodeURIComponent((await res.json()).next.url)).toContain('(hora CDMX)')
  })

  test('include_previous_unpaid false → el mensaje no lista boletos previos', async () => {
    const r = await tenant()
    const p = phone()
    const first = await handleReserve(req(r.tenantId, body({ raffleId: r.raffleId, phone: p, numbers: [20] })))
    expect(first.status).toBe(200)
    // Con el default (true) el segundo apartado sí lista el previo.
    const withPrev = await (await handleReserve(req(r.tenantId, body({ raffleId: r.raffleId, phone: p, numbers: [21] })))).json()
    expect(withPrev.result.previous_unpaid.length).toBeGreaterThan(0)
    expect(decodeURIComponent(withPrev.next.url)).toContain('apartados no pagados')
    await sql`update tenants set settings = settings || ${sql.json({ include_previous_unpaid: false })} where id = ${r.tenantId}`
    const res = await handleReserve(req(r.tenantId, body({ raffleId: r.raffleId, phone: p, numbers: [22] })))
    const { result, next } = await res.json()
    expect(result.previous_unpaid.length).toBeGreaterThan(0)
    expect(decodeURIComponent(next.url)).not.toContain('apartados no pagados')
  })

  test('rifa vencida → 409 closed', async () => {
    const r = await tenant()
    await sql`update raffles set date_mode = 'DATE', draw_date = now() - interval '1 day' where id = ${r.raffleId}`
    const res = await handleReserve(req(r.tenantId, body({ raffleId: r.raffleId })))
    expect(res.status).toBe(409)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toEqual({ error: 'closed', message: 'Esta rifa ya está cerrada.' })
  })

  test('body inválido → 400 invalid_input', async () => {
    const cases: unknown[] = [
      body({ numbers: [] }),
      body({ numbers: [1.5] }),
      body({ numbers: [-1] }),
      body({ phone: '123' }),
      body({ name: '   ' }),
      body({ name: 'x'.repeat(61) }),
      body({ idempotencyKey: 'no-uuid' }),
      body({ sign: 13 }),
      { ...body(), source: 'x' },
      'no es json',
    ]
    for (const c of cases) {
      const res = await handleReserve(req(t.tenantId, c))
      expect(res.status).toBe(400)
      expect(res.headers.get('cache-control')).toBe('no-store')
      expect((await res.json()).error).toBe('invalid_input')
    }
  })

  test('raffleId de otro tenant o sin header → 404', async () => {
    const other = await tenant()
    const res = await handleReserve(req(other.tenantId, body()))
    expect(res.status).toBe(404)
    expect((await res.json()).error).toBe('not_found')
    expect((await handleReserve(req(null, body()))).status).toBe(404)
    expect((await handleReserve(req('no-uuid', body()))).status).toBe(404)
  })
})
