import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createTenant, sql, untilRateLimited } from './helpers'
import { handleBitmap, handleRandom, handleRoulette, handleSearch } from '@/lib/api/raffle-read'
import { handleContact } from '@/lib/api/contact'
import { handleTickets } from '@/lib/api/tickets'
import { bitmapFromBase64, isTaken } from '@/lib/domain/bitmap'

afterAll(async () => {
  // Solo cubetas de esta prueba (IPs 10.77.x.x).
  await sql`delete from rate_limits where key like 'read:ip:10.77.%' or key like 'read:poll:10.77.%'`
  await sql.end()
})

let ipSeq = 0
const ip = () => `10.77.${Math.floor(Math.random() * 250)}.${(ipSeq++ % 250) + 1}`
const req = (path: string, tenantId: string | null, forwarded = ip()) =>
  new Request('http://demo.test' + path, {
    headers: { ...(tenantId ? { 'x-tenant-id': tenantId } : {}), 'x-forwarded-for': forwarded },
  })
const post = (body: unknown, tenantId: string | null, forwarded = ip()) =>
  new Request('http://demo.test/x', {
    method: 'POST',
    headers: {
      ...(tenantId ? { 'x-tenant-id': tenantId } : {}),
      'x-forwarded-for': forwarded,
      'content-type': 'application/json',
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

describe('API de lectura', () => {
  let t: Awaited<ReturnType<typeof createTenant>>
  let other: Awaited<ReturnType<typeof createTenant>>
  beforeAll(async () => {
    t = await createTenant()
    other = await createTenant()
    await sql`select reserve_tickets(${sql.json({
      tenant_id: t.tenantId, raffle_id: t.raffleId, phone: '8991234567', name: 'Ana', last_name: 'Lopez',
      state: 'Tamaulipas', numbers: [1, 8, 99], sign: 0, idempotency_key: crypto.randomUUID(),
    })}, ${ip()})`
  })
  afterAll(async () => {
    await t.cleanup()
    await other.cleanup()
  })

  test('bitmap con ocupados', async () => {
    const res = await handleBitmap(req(`/api/raffles/${t.raffleId}/bitmap`, t.tenantId), t.raffleId)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = await res.json()
    expect(body.total).toBe(1000)
    const bits = bitmapFromBase64(body.bitmap)
    expect(isTaken(bits, 1, 1)).toBe(true)
    expect(isTaken(bits, 8, 1)).toBe(true)
    expect(isTaken(bits, 2, 1)).toBe(false)
  })

  test('rifa de otro tenant y sin header -> 404', async () => {
    const a = await handleBitmap(req(`/x`, other.tenantId), t.raffleId)
    expect(a.status).toBe(404)
    expect((await a.json()).error).toBe('not_found')
    expect((await handleBitmap(req(`/x`, null), t.raffleId)).status).toBe(404)
  })

  test('sign inválido en rifa sin firma -> 400', async () => {
    expect((await handleBitmap(req(`/x?sign=3`, t.tenantId), t.raffleId)).status).toBe(400)
  })

  test('search contains y validaciones', async () => {
    const res = await handleSearch(req(`/x?mode=contains&q=99`, t.tenantId), t.raffleId)
    expect(res.status).toBe(200)
    // 99 está apartado: no debe aparecer; sí otros que contienen 99
    const { numbers } = await res.json()
    expect(numbers).not.toContain(99)
    expect(numbers).toContain(199)
    expect((await handleSearch(req(`/x?mode=contains&q=9a`, t.tenantId), t.raffleId)).status).toBe(400)
    expect((await handleSearch(req(`/x?mode=foo&q=9`, t.tenantId), t.raffleId)).status).toBe(400)
  })

  test('random', async () => {
    const res = await handleRandom(req(`/x?count=5`, t.tenantId), t.raffleId)
    const { numbers } = await res.json()
    expect(numbers).toHaveLength(5)
    expect(new Set(numbers).size).toBe(5)
    expect((await handleRandom(req(`/x?count=0`, t.tenantId), t.raffleId)).status).toBe(400)
    expect((await handleRandom(req(`/x?count=1001`, t.tenantId), t.raffleId)).status).toBe(400)
  })

  test('contact', async () => {
    const res = await handleContact(post({ phone: '+52 899 123 4567' }, t.tenantId))
    expect(res.status).toBe(200)
    expect((await res.json()).exists).toBe(true)
    const bad = await handleContact(post({ phone: '123' }, t.tenantId))
    expect(bad.status).toBe(400)
    expect((await bad.json()).error).toBe('invalid_input')
    expect((await handleContact(post('no es json', t.tenantId))).status).toBe(400)
    expect((await handleContact(post({ phone: 8991234567 }, t.tenantId))).status).toBe(400)
    expect((await handleContact(post({ phone: '8991234567' }, null))).status).toBe(404)
  })

  test('tickets: body inválido → 400; rifa de otro cliente → 404', async () => {
    expect((await handleTickets(post('no es json', t.tenantId))).status).toBe(400)
    expect((await handleTickets(post({ raffleId: t.raffleId, q: '' }, t.tenantId))).status).toBe(400)
    expect((await handleTickets(post({ raffleId: t.raffleId, q: '1', cursor: 'x' }, t.tenantId))).status).toBe(400)
    expect((await handleTickets(post({ raffleId: t.raffleId, q: '1', cursor: -1 }, t.tenantId))).status).toBe(400)
    expect((await handleTickets(post({ raffleId: other.raffleId, q: '1' }, t.tenantId))).status).toBe(404)
    const ok = await handleTickets(post({ raffleId: t.raffleId, q: '8991234567', cursor: 0 }, t.tenantId))
    expect(ok.status).toBe(200)
  })

  test('tickets por teléfono y rate limit', async () => {
    const mine = ip()
    const payload = { raffleId: t.raffleId, q: '8991234567' }
    const res = await handleTickets(post(payload, t.tenantId, mine))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.items.length).toBe(3)
    expect(JSON.stringify(body.items[0].holder)).not.toContain('Lopez')
    // El límite es por cubeta de 1 minuto (30 llamadas): 61 llamadas garantizan un 429 aunque cruce de cubeta.
    let limited: Response | null = null
    for (let i = 0; i < 61 && !limited; i++) {
      const r2 = await handleTickets(post(payload, t.tenantId, mine))
      if (r2.status === 429) limited = r2
    }
    expect(limited).not.toBeNull()
    expect((await limited!.json()).error).toBe('rate_limited')
  })

  test('10 recargas normales desde una IP (bitmap + ruleta por carga) → todas 200', async () => {
    await sql`update tenants set settings = settings || '{"roulette_public": true}'::jsonb where id = ${t.tenantId}`
    const mine = ip()
    for (let i = 0; i < 10; i++) {
      expect((await handleBitmap(req(`/x`, t.tenantId, mine), t.raffleId)).status).toBe(200)
      expect((await handleRoulette(req(`/x`, t.tenantId, mine), t.raffleId)).status).toBe(200)
    }
  })

  // Llena una cubeta de 1 minuto hasta su tope (ventana actual y la siguiente, por si el minuto cambia).
  const fill = (key: string, count: number) => sql`
    insert into rate_limits(key, window_start, count)
    select ${key}, date_bin('1 minute', now() + make_interval(mins => m), timestamptz 'epoch'), ${count}
    from generate_series(0, 1) m
    on conflict (key, window_start) do update set count = excluded.count`
  const throwIf429 = async (res: Promise<Response>) => {
    const r = await res
    if (r.status === 429) throw new Error('rate_limited')
    expect(r.status).toBe(200)
  }

  test('read:poll: exactamente 600/min por IP y rifa, compartido por bitmap y ruleta', async () => {
    // 600 llamadas seguidas tardan > 1 min por el pooler (la serie cruzaría siempre de ventana): se llena la
    // cubeta a 590 (ventana actual y siguiente) y se miden las 10 restantes de forma exacta.
    let mine = ''
    const r = await untilRateLimited(10, '1 minute', async () => {
      mine = ip()
      const m = mine
      await fill(`read:poll:${m}:${t.raffleId}`, 590)
      return (i) =>
        i % 2
          ? sql`select get_taken_bitmap_limited(${t.raffleId}, 0, ${m})`
          : sql`select public_roulette_draws_limited(${t.raffleId}, 20, ${m})`
    })
    expect(r.ok).toBe(10)
    expect(r.error).toMatch(/rate_limited/)
    // Misma IP: otra rifa tiene su propia cubeta y búsqueda/azar van por read:ip.
    await sql`select get_taken_bitmap_limited(${other.raffleId}, 0, ${mine})`
    await sql`select search_numbers_limited(${t.raffleId}, 'contains', '5', 0, ${mine})`
  }, 180_000)

  test('read:ip: exactamente 120/min por IP, compartido por búsqueda y azar (no por rifa)', async () => {
    let mine = ''
    const r = await untilRateLimited(120, '1 minute', () => {
      mine = ip()
      const m = mine
      // Alterna rifas: la cubeta es solo por IP.
      return (i) =>
        i % 2
          ? sql`select search_numbers_limited(${i % 4 === 1 ? t.raffleId : other.raffleId}, 'contains', '5', 0, ${m})`
          : sql`select random_available_limited(${i % 4 === 0 ? t.raffleId : other.raffleId}, 1, 0, ${m})`
    })
    expect(r.ok).toBe(120)
    expect(r.error).toMatch(/rate_limited/)
    // El sondeo de la misma IP no se ve afectado.
    await sql`select get_taken_bitmap_limited(${t.raffleId}, 0, ${mine})`
    await sql`select public_roulette_draws_limited(${t.raffleId}, 20, ${mine})`
  }, 120_000)

  test('handlers: cubeta de sondeo llena → bitmap y ruleta 429 (no-store); búsqueda, azar y otra IP siguen en 200', async () => {
    await sql`update tenants set settings = settings || '{"roulette_public": true}'::jsonb where id = ${t.tenantId}`
    const mine = ip()
    await fill(`read:poll:${mine}:${t.raffleId}`, 600)
    for (const res of [
      await handleBitmap(req(`/x`, t.tenantId, mine), t.raffleId),
      await handleRoulette(req(`/x`, t.tenantId, mine), t.raffleId),
    ]) {
      expect(res.status).toBe(429)
      expect(res.headers.get('cache-control')).toBe('no-store')
      expect((await res.json()).error).toBe('rate_limited')
    }
    await throwIf429(handleSearch(req(`/x?mode=contains&q=5`, t.tenantId, mine), t.raffleId))
    await throwIf429(handleRandom(req(`/x?count=1`, t.tenantId, mine), t.raffleId))
    await throwIf429(handleBitmap(req(`/x`, t.tenantId, ip()), t.raffleId))
  })

  test('handlers: cubeta read:ip llena → búsqueda y azar 429; el sondeo de la misma IP sigue en 200', async () => {
    await sql`update tenants set settings = settings || '{"roulette_public": true}'::jsonb where id = ${t.tenantId}`
    const mine = ip()
    await fill(`read:ip:${mine}`, 120)
    for (const res of [
      await handleSearch(req(`/x?mode=contains&q=5`, t.tenantId, mine), t.raffleId),
      await handleRandom(req(`/x?count=1`, t.tenantId, mine), t.raffleId),
    ]) {
      expect(res.status).toBe(429)
      expect((await res.json()).error).toBe('rate_limited')
    }
    await throwIf429(handleBitmap(req(`/x`, t.tenantId, mine), t.raffleId))
    await throwIf429(handleRoulette(req(`/x`, t.tenantId, mine), t.raffleId))
  })
})
