import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { randomUUID } from 'node:crypto'
import { createTenant, sql } from './helpers'

// IPs y teléfonos aleatorios por prueba: los límites de uso (10/min por IP, 5/min por teléfono)
// son globales y las pruebas deben poder correrse varias veces seguidas.
const usedIps: string[] = []
const runId = Math.floor(Math.random() * 200) + 20
let ipSeq = 0
const nextIp = () => {
  ipSeq++
  const ip = `198.${runId}.${Math.floor(ipSeq / 250)}.${ipSeq % 250}`
  usedIps.push(ip)
  return ip
}
const rndPhone = () => '89' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0')

type Tenant = Awaited<ReturnType<typeof createTenant>>
const tenants: Tenant[] = []
async function tenant(opts: Parameters<typeof createTenant>[0] = {}) {
  const t = await createTenant(opts)
  tenants.push(t)
  return t
}

afterAll(async () => {
  for (const t of tenants) {
    await sql`delete from rate_limits where key like ${'reserve:phone:' + t.tenantId + ':%'}`
    await t.cleanup()
  }
  const keys = usedIps.flatMap((ip) => [`reserve:ip:${ip}`, `lookup:ip:${ip}`])
  if (keys.length) await sql`delete from rate_limits where key = any(${keys})`
  await sql.end()
})

/* eslint-disable @typescript-eslint/no-explicit-any */
const reserve = (p: object, ip = nextIp()): Promise<any> =>
  sql`select reserve_tickets(${sql.json(p as any)}, ${ip}) as r`.then((x) => x[0].r)

describe('reserve_tickets', () => {
  let t: Tenant
  const payload = (o: Record<string, unknown> = {}) => ({
    tenant_id: t.tenantId, raffle_id: t.raffleId, phone: rndPhone(), name: 'Juan', last_name: 'Pérez',
    state: 'TAMAULIPAS', numbers: [10, 11], sign: null, source: null, idempotency_key: randomUUID(), ...o,
  })

  beforeAll(async () => {
    t = await tenant()
  })

  test('aparta y calcula total', async () => {
    const r = await reserve(payload())
    expect(r.ok).toEqual([10, 11])
    expect(r.replaced).toEqual([])
    expect(r.rejected).toEqual([])
    expect(r.total).toBe(118)
    expect(r.currency).toBe('MXN')
    expect(r.folio).toMatch(/^JUAN\d{6}$/)
    expect(r.seller_phone).toMatch(/^\d{10}$/)
    expect(r.previous_unpaid).toEqual([])
    expect(r.extra_numbers).toEqual({ '10': [], '11': [] })
    const [res] = await sql`select total, folio, seller_id, expires_at, result from reservations where id = ${r.reservation_id}`
    expect(Number(res.total)).toBe(118)
    expect(res.folio).toBe(r.folio)
    expect(res.seller_id).not.toBeNull()
    expect(res.expires_at).not.toBeNull()
    expect(res.result).toEqual(r)
    const tk = await sql`select number, status, seller_id from tickets where reservation_id = ${r.reservation_id} order by number`
    expect(tk.map((x) => x.number)).toEqual([10, 11])
    expect(tk.every((x) => x.status === 'reserved' && x.seller_id === res.seller_id)).toBe(true)
  })

  // Rifas propias: los perdedores reciben reemplazos al azar que podrían pisar números de otras pruebas.
  test('50 en paralelo por el mismo número: gana exactamente 1', async () => {
    const own = await tenant()
    const rs = await Promise.all(Array.from({ length: 50 }, () =>
      reserve(payload({ tenant_id: own.tenantId, raffle_id: own.raffleId, numbers: [500] })).catch((e) => ({ error: e.message }))))
    expect(rs.filter((r: any) => r.error)).toEqual([])
    expect(rs.filter((r: any) => r.ok?.includes(500))).toHaveLength(1)
    const [{ n }] = await sql`select count(*)::int as n from tickets where raffle_id = ${own.raffleId} and number = 500`
    expect(n).toBe(1)
  })

  test('no_replace en el payload público se ignora: sigue reemplazando tomados', async () => {
    const own = await tenant()
    await reserve(payload({ tenant_id: own.tenantId, raffle_id: own.raffleId, numbers: [30] }))
    const r = await reserve(payload({ tenant_id: own.tenantId, raffle_id: own.raffleId, numbers: [30], no_replace: true }))
    expect(r.rejected).toEqual([])
    expect(r.replaced).toHaveLength(1)
    expect(r.replaced[0].original).toBe(30)
  })

  test('reemplaza tomados cuando replace_taken_numbers', async () => {
    const own = await tenant()
    await reserve(payload({ tenant_id: own.tenantId, raffle_id: own.raffleId, numbers: [20] }))
    const r = await reserve(payload({ tenant_id: own.tenantId, raffle_id: own.raffleId, numbers: [20] }))
    expect(r.ok).toEqual([])
    expect(r.replaced).toHaveLength(1)
    expect(r.replaced[0].original).toBe(20)
    const rep = r.replaced[0].replacement
    expect(rep).not.toBe(20)
    expect(rep).toBeGreaterThanOrEqual(1)
    expect(rep).toBeLessThanOrEqual(1000)
    expect(r.total).toBe(59)
    const [tk] = await sql`select reservation_id from tickets where raffle_id = ${own.raffleId} and number = ${rep}`
    expect(tk.reservation_id).toBe(r.reservation_id)
  })

  test('idempotente', async () => {
    const p = payload({ numbers: [30] })
    const a = await reserve(p)
    const b = await reserve(p)
    expect(b).toEqual(a)
    const [{ n }] = await sql`select count(*)::int as n from reservations where idempotency_key = ${p.idempotency_key}`
    expect(n).toBe(1)
  })

  test('idempotente en paralelo', async () => {
    const p = payload({ numbers: [31] })
    const [a, b] = await Promise.all([reserve(p), reserve(p)])
    expect(b).toEqual(a)
    const [{ n }] = await sql`select count(*)::int as n from reservations where idempotency_key = ${p.idempotency_key}`
    expect(n).toBe(1)
  })

  test('contacto bloqueado → blocked', async () => {
    const phone = rndPhone()
    await sql`insert into contacts(tenant_id, phone, blocked) values (${t.tenantId}, ${phone}, true)`
    await expect(reserve(payload({ phone, numbers: [50] }))).rejects.toThrow(/blocked/)
  })

  test('fuera de rango → invalid_input', async () => {
    await expect(reserve(payload({ numbers: [0] }))).rejects.toThrow(/invalid_input/)
    await expect(reserve(payload({ numbers: [1001] }))).rejects.toThrow(/invalid_input/)
  })

  test('entradas inválidas → invalid_input', async () => {
    await expect(reserve(payload({ numbers: [60, 60] }))).rejects.toThrow(/invalid_input/)
    await expect(reserve(payload({ numbers: [] }))).rejects.toThrow(/invalid_input/)
    await expect(reserve(payload({ numbers: [1.5] }))).rejects.toThrow(/invalid_input/)
    await expect(reserve(payload({ phone: '899123' }))).rejects.toThrow(/invalid_input/)
    await expect(reserve(payload({ sign: 3 }))).rejects.toThrow(/invalid_input/)
    await expect(reserve(payload({ raffle_id: 'nope' }))).rejects.toThrow(/invalid_input/)
  })

  test('llave reutilizada con otro teléfono → invalid_input sin datos', async () => {
    const p = payload({ numbers: [120] })
    await reserve(p)
    const err = await reserve({ ...p, phone: rndPhone() }).catch((e) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err.message).toBe('invalid_input')
    expect(JSON.stringify(err)).not.toMatch(/folio|reservation_id|seller_phone/)
  })

  test('llave reutilizada con otra rifa → invalid_input', async () => {
    const other = await tenant()
    const p = payload({ numbers: [121] })
    await reserve(p)
    await expect(reserve({ ...p, tenant_id: other.tenantId, raffle_id: other.raffleId })).rejects.toThrow(/^invalid_input$/)
  })

  test('sin tenant_id → invalid_input', async () => {
    const p: Record<string, unknown> = payload({ numbers: [122] })
    delete p.tenant_id
    await expect(reserve(p)).rejects.toThrow(/invalid_input/)
    await expect(reserve(payload({ tenant_id: 'x', numbers: [122] }))).rejects.toThrow(/invalid_input/)
  })

  test('tenant_id de otro tenant → not_found', async () => {
    const other = await tenant()
    await expect(reserve(payload({ tenant_id: other.tenantId, numbers: [123] }))).rejects.toThrow(/not_found/)
  })

  test('signo 0 aceptado en rifa sin signo', async () => {
    const r = await reserve(payload({ sign: 0, numbers: [124] }))
    expect(r.ok).toEqual([124])
  })

  test('rifa inexistente → not_found', async () => {
    await expect(reserve(payload({ raffle_id: randomUUID() }))).rejects.toThrow(/not_found/)
  })

  test('teléfono con formato se normaliza', async () => {
    const r = await reserve(payload({ phone: '(899) 111-2233', numbers: [70] }))
    expect(r.ok).toEqual([70])
    const [c] = await sql`select phone from contacts c join reservations r on r.contact_id = c.id where r.id = ${r.reservation_id}`
    expect(c.phone).toBe('8991112233')
  })

  test('más de max_per_reservation → invalid_input', async () => {
    const numbers = Array.from({ length: 501 }, (_, i) => i + 1)
    await expect(reserve(payload({ numbers }))).rejects.toThrow(/invalid_input/)
  })

  test('límite por teléfono', async () => {
    // evitar cruzar el límite de ventana de 1 minuto en medio de la prueba
    const [{ s }] = await sql`select extract(second from now())::float as s`
    if (s > 50) await new Promise((r) => setTimeout(r, (61 - s) * 1000))
    const phone = rndPhone()
    for (let i = 0; i < 5; i++) {
      const r = await reserve(payload({ phone, numbers: [600 + i] }))
      expect(r.ok).toEqual([600 + i])
    }
    await expect(reserve(payload({ phone, numbers: [610] }))).rejects.toThrow(/rate_limited/)
  })

  test('límite por IP', async () => {
    const [{ s }] = await sql`select extract(second from now())::float as s`
    if (s > 50) await new Promise((r) => setTimeout(r, (61 - s) * 1000))
    const ip = nextIp()
    for (let i = 0; i < 10; i++) {
      const r = await reserve(payload({ numbers: [700 + i] }), ip)
      expect(r.ok).toEqual([700 + i])
    }
    await expect(reserve(payload({ numbers: [720] }), ip)).rejects.toThrow(/rate_limited/)
  })

  test('folio con nombre corto y acentos', async () => {
    expect((await reserve(payload({ name: 'Jo', numbers: [40] }))).folio).toMatch(/^JOXX\d{6}$/)
    expect((await reserve(payload({ name: 'José', numbers: [41] }))).folio).toMatch(/^JOSE\d{6}$/)
    expect((await reserve(payload({ name: 'ñu', numbers: [42] }))).folio).toMatch(/^ÑUXX\d{6}$/)
  })

  test('previous_unpaid incluye apartados anteriores del contacto', async () => {
    const phone = rndPhone()
    await reserve(payload({ phone, numbers: [80, 81] }))
    const r = await reserve(payload({ phone, numbers: [82] }))
    expect(r.previous_unpaid).toEqual([{ number: 80 }, { number: 81 }])
  })

  test('lookup_contact devuelve no pagados', async () => {
    const phone = rndPhone()
    await reserve(payload({ phone, numbers: [90, 91], name: 'Ana', last_name: 'López', state: 'NUEVO LEON' }))
    const [{ r }] = await sql`select lookup_contact(${t.tenantId}, ${phone}, ${nextIp()}) as r`
    expect(r.exists).toBe(true)
    expect(r.name).toBe('Ana')
    expect(r.last_name).toBe('López')
    expect(r.state).toBe('NUEVO LEON')
    expect(r.blocked).toBe(false)
    expect(r.unpaid).toEqual([{ raffle_code: 'T001', number: 90, sign: 0 }, { raffle_code: 'T001', number: 91, sign: 0 }])
    const [{ x }] = await sql`select lookup_contact(${t.tenantId}, ${rndPhone()}, ${nextIp()}) as x`
    expect(x.exists).toBe(false)
    expect(x.unpaid).toEqual([])
  })

  test('lookup_contact límite por IP', async () => {
    const ip = nextIp()
    const [{ s }] = await sql`select extract(second from now())::float as s`
    if (s > 50) await new Promise((r) => setTimeout(r, (61 - s) * 1000))
    for (let i = 0; i < 30; i++) await sql`select lookup_contact(${t.tenantId}, ${rndPhone()}, ${ip})`
    await expect(sql`select lookup_contact(${t.tenantId}, ${rndPhone()}, ${ip})`).rejects.toThrow(/rate_limited/)
  })
})

describe('reserve_tickets: variantes de rifa', () => {
  const base = (t: Tenant, o: Record<string, unknown> = {}) => ({
    tenant_id: t.tenantId, raffle_id: t.raffleId, phone: rndPhone(), name: 'Juan', last_name: 'Pérez',
    state: 'TAMAULIPAS', numbers: [10], sign: null, source: null, idempotency_key: randomUUID(), ...o,
  })

  test('rechaza tomados cuando replace_taken_numbers=false', async () => {
    const t = await tenant()
    await sql`update tenants set settings = settings || '{"replace_taken_numbers": false}' where id = ${t.tenantId}`
    await reserve(base(t, { numbers: [20] }))
    const r = await reserve(base(t, { numbers: [20, 21] }))
    expect(r.ok).toEqual([21])
    expect(r.replaced).toEqual([])
    expect(r.rejected).toEqual([20])
    expect(r.total).toBe(59)
  })

  test('todos rechazados: sin reserva guardada', async () => {
    const t = await tenant()
    await sql`update tenants set settings = settings || '{"replace_taken_numbers": false}' where id = ${t.tenantId}`
    await reserve(base(t, { numbers: [20] }))
    const p = base(t, { numbers: [20] })
    const r = await reserve(p)
    expect(r.ok).toEqual([])
    expect(r.rejected).toEqual([20])
    expect(r.reservation_id).toBeNull()
    expect(r.total).toBe(0)
    const [{ n }] = await sql`select count(*)::int as n from reservations where idempotency_key = ${p.idempotency_key}`
    expect(n).toBe(0)
  })

  test('rifa vencida → closed', async () => {
    const t = await tenant()
    await sql`update raffles set date_mode = 'DATE', draw_date = now() - interval '1 day' where id = ${t.raffleId}`
    await expect(reserve(base(t))).rejects.toThrow(/closed/)
  })

  test('SOLD_OUT con draw_date pasada sigue apartando', async () => {
    const t = await tenant()
    await sql`update raffles set date_mode = 'SOLD_OUT', draw_date = now() - interval '1 day' where id = ${t.raffleId}`
    const r = await reserve(base(t))
    expect(r.ok).toEqual([10])
  })

  test('rifa inactiva o no lista → closed', async () => {
    const t = await tenant()
    await sql`update raffles set is_ready_for_sale = false where id = ${t.raffleId}`
    await expect(reserve(base(t))).rejects.toThrow(/closed/)
    await sql`update raffles set is_ready_for_sale = true, is_active = false where id = ${t.raffleId}`
    await expect(reserve(base(t))).rejects.toThrow(/closed/)
  })

  test('estado no permitido → invalid_input', async () => {
    const t = await tenant()
    await sql`update tenants set allowed_states = '{TAMAULIPAS}' where id = ${t.tenantId}`
    await expect(reserve(base(t, { state: 'JALISCO' }))).rejects.toThrow(/invalid_input/)
    const r = await reserve(base(t, { state: 'tamaulipas' }))
    expect(r.ok).toEqual([10])
  })

  test('start_from 0 acepta el 0', async () => {
    const t = await tenant({ startFrom: 0, totalTickets: 100, digits: 2 })
    const r = await reserve(base(t, { numbers: [0] }))
    expect(r.ok).toEqual([0])
    await expect(reserve(base(t, { numbers: [100] }))).rejects.toThrow(/invalid_input/)
  })

  test('rifa por signo exige signo 1–12', async () => {
    const t = await tenant()
    await sql`update raffles set is_sign = true where id = ${t.raffleId}`
    await expect(reserve(base(t, { sign: null }))).rejects.toThrow(/invalid_input/)
    await expect(reserve(base(t, { sign: 13 }))).rejects.toThrow(/invalid_input/)
    const a = await reserve(base(t, { sign: 3 }))
    const b = await reserve(base(t, { sign: 4 }))
    expect(a.ok).toEqual([10])
    expect(b.ok).toEqual([10])
    const [tk] = await sql`select sign from tickets where reservation_id = ${a.reservation_id}`
    expect(tk.sign).toBe(3)
  })

  test('extra_numbers guardados', async () => {
    const t = await tenant()
    await sql`update raffles set opportunity_offsets = '{1000}', opportunity_type = 'direct' where id = ${t.raffleId}`
    const r = await reserve(base(t, { numbers: [10] }))
    expect(r.extra_numbers).toEqual({ '10': [1010] })
    const [tk] = await sql`select extra_numbers from tickets where raffle_id = ${t.raffleId} and number = 10`
    expect(tk.extra_numbers).toEqual([1010])
  })

  test('rifa gratis → total 0; sin vendedores usa primary_phone', async () => {
    const t = await tenant()
    await sql`update raffles set is_free = true where id = ${t.raffleId}`
    await sql`update tenants set primary_phone = '8991231234' where id = ${t.tenantId}`
    await sql`delete from sellers where tenant_id = ${t.tenantId}`
    const r = await reserve(base(t, { numbers: [10, 11, 12] }))
    expect(r.total).toBe(0)
    expect(r.seller_phone).toBe('8991231234')
  })
})
