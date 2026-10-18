import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { randomUUID } from 'node:crypto'
import { createTenant, sql, untilRateLimited } from './helpers'

const usedIps: string[] = []
const runId = Math.floor(Math.random() * 200) + 20
let ipSeq = 0
const nextIp = () => {
  ipSeq++
  const ip = `197.${runId}.${Math.floor(ipSeq / 250)}.${ipSeq % 250}`
  usedIps.push(ip)
  return ip
}
const rndPhone = () => '88' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0')

type Tenant = Awaited<ReturnType<typeof createTenant>>
const tenants: Tenant[] = []
async function tenant(opts: Parameters<typeof createTenant>[0] = {}) {
  const t = await createTenant(opts)
  tenants.push(t)
  return t
}

afterAll(async () => {
  for (const t of tenants) {
    await sql`delete from rate_limits where key like ${'proof:phone:' + t.tenantId + ':%'} or key like ${'reserve:phone:' + t.tenantId + ':%'}`
    await t.cleanup()
  }
  const keys = [...usedIps.flatMap((ip) => [`reserve:ip:${ip}`, `lookup:ip:${ip}`, `proof:ip:${ip}`]), 'lookup:ip:unknown']
  if (keys.length) await sql`delete from rate_limits where key = any(${keys})`
  await sql.end()
})

/* eslint-disable @typescript-eslint/no-explicit-any */
async function reserve(t: Tenant, numbers: number[], phone = rndPhone(), name = 'Juan', last = 'Pérez'): Promise<any> {
  const p = {
    tenant_id: t.tenantId, raffle_id: t.raffleId, phone, name, last_name: last, state: 'TAMAULIPAS',
    numbers, sign: null, source: null, idempotency_key: randomUUID(),
  }
  const r = await sql`select reserve_tickets(${sql.json(p as any)}, ${nextIp()}) as r`
  return { ...r[0].r, phone }
}
const err = async (p: Promise<unknown>) => p.then(() => null, (e: Error) => e.message)

describe('mask_name', () => {
  const q = async (s: string | null) => (await sql`select mask_name(${s}) as m`)[0].m
  test('enmascara', async () => {
    expect(await q('JUAN')).toBe('JUA***')
    expect(await q('JO')).toBe('JO***')
    expect(await q('ÑOÑO')).toBe('ÑOÑ***')
    expect(await q('')).toBe('')
    expect(await q(null)).toBe('')
  })
})

describe('lookup_tickets', () => {
  let t: Tenant
  let phone: string
  beforeAll(async () => {
    t = await tenant()
    const r = await reserve(t, [10, 20])
    phone = r.phone
  })
  const lookup = (q: string, cursor: number | null = null, ip: string | null = nextIp(), tid = t.tenantId): Promise<any> =>
    sql`select lookup_tickets(${tid}, ${t.raffleId}, ${q}, ${cursor}, ${ip}) as r`.then((x) => x[0].r)

  test('por teléfono, enmascarado', async () => {
    const r = await lookup(phone)
    expect(r.items.map((i: any) => i.number)).toEqual([10, 20])
    expect(r.items[0].holder).toBe('Jua*** Pér***')
    expect(r.items[0].status).toBe('reserved')
    expect(JSON.stringify(r)).not.toContain(phone)
    expect(r.next_cursor).toBeNull()
  })
  test('por número', async () => {
    const r = await lookup('10')
    expect(r.items).toHaveLength(1)
    expect(r.items[0].number).toBe(10)
    expect((await lookup('11')).items).toEqual([])
  })
  test('entrada inválida y otro tenant', async () => {
    expect(await err(lookup('abc'))).toMatch(/invalid_input/)
    const other = await tenant()
    expect(await err(lookup('10', null, nextIp(), other.tenantId))).toMatch(/not_found/)
  })
  test('paginación por cursor', async () => {
    const own = await tenant()
    const ph = rndPhone()
    const [c] = await sql`insert into contacts(tenant_id, phone, name, last_name) values (${own.tenantId}, ${ph}, 'Ana', 'Lopez') returning id`
    const [res] = await sql`insert into reservations(tenant_id, raffle_id, contact_id, idempotency_key) values (${own.tenantId}, ${own.raffleId}, ${c.id}, ${randomUUID()}) returning id`
    await sql`insert into tickets(raffle_id, sign, number, tenant_id, reservation_id, contact_id, status)
      select ${own.raffleId}, 0, n, ${own.tenantId}, ${res.id}, ${c.id}, 'reserved' from generate_series(1, 501) n`
    const q = (cur: number | null): Promise<any> =>
      sql`select lookup_tickets(${own.tenantId}, ${own.raffleId}, ${ph}, ${cur}, ${nextIp()}) as r`.then((x) => x[0].r)
    const p1 = await q(null)
    expect(p1.items).toHaveLength(500)
    expect(p1.next_cursor).toBe(500)
    const p2 = await q(p1.next_cursor)
    expect(p2.items.map((i: any) => i.number)).toEqual([501])
    expect(p2.next_cursor).toBeNull()
  })
  test('proofs: por teléfono los del contacto en la rifa (estado, motivo, fecha; más reciente primero, máx 10); por número []', async () => {
    const own = await tenant()
    const r = await reserve(own, [5])
    const q = (query: string): Promise<any> =>
      sql`select lookup_tickets(${own.tenantId}, ${own.raffleId}, ${query}, ${null}, ${nextIp()}) as r`.then((x) => x[0].r)
    expect((await q(r.phone)).proofs).toEqual([])
    const [c] = await sql`select id from contacts where tenant_id = ${own.tenantId} and phone = ${r.phone}`
    const path = (i: number) => `${own.tenantId}/${own.raffleId}/${r.phone}/p${i}.jpg`
    for (let i = 0; i < 11; i++) {
      await sql`insert into payment_proofs(tenant_id, raffle_id, contact_id, storage_path, status, reject_reason, created_at)
        values (${own.tenantId}, ${own.raffleId}, ${c.id}, ${path(i)}, 'rejected', ${'Motivo ' + i}, now() - make_interval(mins => ${60 - i}))`
    }
    await sql`insert into payment_proofs(tenant_id, raffle_id, contact_id, storage_path, status)
      values (${own.tenantId}, ${own.raffleId}, ${c.id}, ${path(99)}, 'pending')`
    const byPhone = await q(r.phone)
    expect(byPhone.items.map((i: any) => i.number)).toEqual([5])
    expect(byPhone.proofs).toHaveLength(10)
    expect(Object.keys(byPhone.proofs[0]).sort()).toEqual(['created_at', 'reject_reason', 'status'])
    expect(byPhone.proofs[0]).toMatchObject({ status: 'pending', reject_reason: null })
    expect(byPhone.proofs[1]).toMatchObject({ status: 'rejected', reject_reason: 'Motivo 10' })
    expect(byPhone.proofs[9].reject_reason).toBe('Motivo 2')
    const text = JSON.stringify(byPhone)
    expect(text).not.toContain(r.phone)
    expect(text).not.toContain('.jpg')
    expect((await q('5')).proofs).toEqual([])
    expect((await q(rndPhone())).proofs).toEqual([])
  })
  test('límite por IP: exactamente 30 por minuto (sin depender del minuto)', async () => {
    const r = await untilRateLimited(30, '1 minute', () => {
      const ip = nextIp()
      return () => lookup('10', null, ip)
    })
    expect(r.ok).toBe(30)
    expect(r.error).toMatch(/rate_limited/)
  })
})

describe('lookup_tickets sin IP', () => {
  test('IP nula comparte el cubo unknown y se limita', async () => {
    const t = await tenant()
    // Exacto y sin depender del minuto; cada intento parte del cubo `unknown` vacío (la llave es fija).
    const r = await untilRateLimited(30, '1 minute', async () => {
      await sql`delete from rate_limits where key = 'lookup:ip:unknown'`
      return () => sql`select lookup_tickets(${t.tenantId}, ${t.raffleId}, '10', ${null}, ${null}) as r`
    })
    expect(r.ok).toBe(30)
    expect(r.error).toMatch(/rate_limited/)
  })
})

describe('attach_proof', () => {
  let t: Tenant
  beforeAll(async () => {
    t = await tenant()
  })
  const pth = (f: string) => `${t.tenantId}/${t.raffleId}/${f}`
  const attach = (phone: string, path = pth('x.jpg'), tid = t.tenantId): Promise<any> =>
    sql`select attach_proof(${tid}, ${t.raffleId}, ${phone}, ${path}) as id`.then((x) => x[0].id)

  test('mueve a in_review y crea comprobante pending; segunda subida ok', async () => {
    const r = await reserve(t, [30, 31])
    const id = await attach(r.phone)
    const [p] = await sql`select status, contact_id, storage_path from payment_proofs where id = ${id}`
    expect(p.status).toBe('pending')
    const tk = await sql`select status from tickets where reservation_id = ${r.reservation_id}`
    expect(tk.every((x) => x.status === 'in_review')).toBe(true)
    const id2 = await attach(r.phone, pth('y.jpg'))
    expect(id2).not.toBe(id)
  })
  test('sin apartados → no_reserved_tickets', async () => {
    expect(await err(attach(rndPhone()))).toMatch(/no_reserved_tickets/)
  })
  test('teléfono inválido y tenant ajeno', async () => {
    expect(await err(attach('123'))).toMatch(/invalid_input/)
    const other = await tenant()
    expect(await err(attach(rndPhone(), pth('z.jpg'), other.tenantId))).toMatch(/not_found/)
  })
  test('boletos ya liberados → no_reserved_tickets y sin comprobante huérfano', async () => {
    const r = await reserve(t, [50])
    await sql`update reservations set expires_at = now() - interval '1 minute' where id = ${r.reservation_id}`
    await sql`select release_expired()`
    expect(await err(attach(r.phone))).toMatch(/no_reserved_tickets/)
    const [{ n }] = await sql`select count(*)::int as n from payment_proofs where raffle_id = ${t.raffleId} and storage_path = ${pth('x.jpg')} and contact_id = (select id from contacts where tenant_id = ${t.tenantId} and phone = ${r.phone})`
    expect(n).toBe(0)
  })
  test('ruta con prefijo incorrecto → invalid_input y sin comprobante', async () => {
    const r = await reserve(t, [60])
    for (const bad of ['p/x.jpg', `proofs/${t.tenantId}/${t.raffleId}/x.jpg`, `${t.tenantId}/${randomUUID()}/x.jpg`, `${randomUUID()}/${t.raffleId}/x.jpg`]) {
      expect(await err(attach(r.phone, bad))).toMatch(/invalid_input/)
    }
    const [{ n }] = await sql`select count(*)::int as n from payment_proofs where raffle_id = ${t.raffleId} and contact_id = (select id from contacts where tenant_id = ${t.tenantId} and phone = ${r.phone})`
    expect(n).toBe(0)
  })
  test('ya no consume proof:phone (lo consume proof_precheck): 6 subidas seguidas → ok', async () => {
    const r = await reserve(t, [40])
    const rs = []
    for (let i = 0; i < 6; i++) rs.push(await err(attach(r.phone, pth(`l${i}.jpg`))))
    expect(rs.every((x) => x === null)).toBe(true)
  })
})

describe('proof_precheck', () => {
  let t: Tenant
  beforeAll(async () => {
    t = await tenant()
  })
  // Devuelve el boolean de proof_precheck (0033: true = tiene boletos reserved/in_review; false = no).
  const check = (phone: string, tid = t.tenantId, raffleId = t.raffleId, ip = nextIp()): Promise<boolean> =>
    sql`select proof_precheck(${tid}, ${raffleId}, ${phone}, ${ip}) as ok`.then((x) => x[0].ok as boolean)

  test('con reserved o in_review → true y no cambia boletos ni crea comprobantes', async () => {
    const r = await reserve(t, [70, 71])
    expect(await check(r.phone)).toBe(true)
    const tk = await sql`select status from tickets where reservation_id = ${r.reservation_id}`
    expect(tk.every((x) => x.status === 'reserved')).toBe(true)
    await sql`update tickets set status = 'in_review' where reservation_id = ${r.reservation_id}`
    expect(await check(r.phone)).toBe(true)
    const [{ n }] = await sql`select count(*)::int as n from payment_proofs where raffle_id = ${t.raffleId}
      and contact_id = (select id from contacts where tenant_id = ${t.tenantId} and phone = ${r.phone})`
    expect(n).toBe(0)
  })
  test('sin apartados, solo pagados o de otra rifa → false (sin excepción)', async () => {
    expect(await check(rndPhone())).toBe(false)
    const r = await reserve(t, [72])
    await sql`update tickets set status = 'paid', paid_at = now() where reservation_id = ${r.reservation_id}`
    expect(await check(r.phone)).toBe(false)
    const other = await tenant()
    const o = await reserve(other, [73])
    expect(await check(o.phone)).toBe(false)
  })
  test('teléfono inválido y rifa de otro tenant', async () => {
    expect(await err(check('123'))).toMatch(/invalid_input/)
    const other = await tenant()
    expect(await err(check(rndPhone(), other.tenantId))).toMatch(/not_found/)
  })
  test('límite proof:phone: exactamente 5 por 10 min (sin depender del reloj)', async () => {
    const r = await untilRateLimited(5, '10 minutes', async (n) => {
      const r0 = await reserve(t, [74 + n * 2])
      return () => check(r0.phone)
    })
    expect(r.ok).toBe(5)
    expect(r.error).toMatch(/rate_limited/)
  })
  test('límite proof:phone: las respuestas negativas también cuentan (5 por 10 min)', async () => {
    const r = await untilRateLimited(5, '10 minutes', () => {
      const phone = rndPhone()
      return async () => {
        expect(await check(phone)).toBe(false)
      }
    })
    expect(r.ok).toBe(5)
    expect(r.error).toMatch(/rate_limited/)
  })
  test('límite proof:ip: exactamente 20 por 10 min, contando las respuestas negativas (el oráculo)', async () => {
    let limitedIp = ''
    const r = await untilRateLimited(20, '10 minutes', () => {
      const ip = nextIp()
      limitedIp = ip
      // Teléfonos distintos sin apartados: cada respuesta es false y no toca la misma cubeta de teléfono.
      return async () => {
        expect(await check(rndPhone(), t.tenantId, t.raffleId, ip)).toBe(false)
      }
    })
    expect(r.ok).toBe(20)
    expect(r.error).toMatch(/rate_limited/)
    // La IP limitada no gasta la cubeta del teléfono ajeno (el límite por IP se cuenta primero).
    const victim = (await reserve(t, [90])).phone
    expect(await err(check(victim, t.tenantId, t.raffleId, limitedIp))).toMatch(/rate_limited/)
    const [{ n }] = await sql`select count(*)::int as n from rate_limits where key = ${'proof:phone:' + t.tenantId + ':' + victim}`
    expect(n).toBe(0)
    // Otra IP sigue respondiendo.
    expect(await check(victim)).toBe(true)
  })
})

describe('release_expired', () => {
  test('rifa por signo: libera ambos signos', async () => {
    const t = await tenant()
    await sql`update raffles set is_sign = true where id = ${t.raffleId}`
    const mk = async (sign: number) => {
      const p = { tenant_id: t.tenantId, raffle_id: t.raffleId, phone: rndPhone(), name: 'Ana', last_name: 'Lopez',
        state: 'TAMAULIPAS', numbers: [9], sign, source: null, idempotency_key: randomUUID() }
      return (await sql`select reserve_tickets(${sql.json(p as any)}, ${nextIp()}) as r`)[0].r
    }
    const a = await mk(1)
    const b = await mk(2)
    await sql`update reservations set expires_at = now() - interval '1 minute' where id = any(${[a.reservation_id, b.reservation_id]})`
    const [{ n }] = await sql`select release_expired() as n`
    expect(n).toBeGreaterThanOrEqual(2)
    const rel = await sql`select sign from released_tickets where raffle_id = ${t.raffleId} order by sign`
    expect(rel.map((x) => x.sign)).toEqual([1, 2])
    expect(await sql`select 1 from tickets where raffle_id = ${t.raffleId}`).toHaveLength(0)
  })

  test('libera solo reserved vencidos', async () => {
    const t = await tenant()
    const a = await reserve(t, [1, 2])
    const b = await reserve(t, [3, 4])
    const c = await reserve(t, [5])
    await sql`update reservations set expires_at = now() - interval '1 minute' where id = any(${[a.reservation_id, b.reservation_id]})`
    await sql`update tickets set status = 'in_review' where reservation_id = ${b.reservation_id}`
    const [{ n }] = await sql`select release_expired() as n`
    expect(n).toBeGreaterThanOrEqual(2)
    expect(await sql`select 1 from tickets where reservation_id = ${a.reservation_id}`).toHaveLength(0)
    const rel = await sql`select number, reason, released_by, status from released_tickets where reservation_id = ${a.reservation_id} order by number`
    expect(rel.map((x) => x.number)).toEqual([1, 2])
    expect(rel.every((x) => x.reason === 'expired' && x.released_by === null && x.status === 'reserved')).toBe(true)
    expect(await sql`select 1 from tickets where reservation_id = ${b.reservation_id}`).toHaveLength(2)
    expect(await sql`select 1 from tickets where reservation_id = ${c.reservation_id}`).toHaveLength(1)
  })
  test('expires_at se anula en reservas vencidas sin boletos reserved', async () => {
    const t = await tenant()
    const a = await reserve(t, [11])
    const b = await reserve(t, [12])
    await sql`update reservations set expires_at = now() - interval '1 minute' where id = any(${[a.reservation_id, b.reservation_id]})`
    await sql`update tickets set status = 'in_review' where reservation_id = ${b.reservation_id}`
    await sql`select release_expired()`
    const [ra] = await sql`select expires_at from reservations where id = ${a.reservation_id}`
    const [rb] = await sql`select expires_at from reservations where id = ${b.reservation_id}`
    expect(ra.expires_at).toBeNull()
    expect(rb.expires_at).toBeNull()
    const tk = await sql`select status from tickets where reservation_id = ${b.reservation_id}`
    expect(tk.map((x) => x.status)).toEqual(['in_review'])
  })
  test('reservation_minutes null nunca vence', async () => {
    const t = await tenant()
    await sql`update raffles set reservation_minutes = null where id = ${t.raffleId}`
    const r = await reserve(t, [7])
    const [res] = await sql`select expires_at from reservations where id = ${r.reservation_id}`
    expect(res.expires_at).toBeNull()
    await sql`select release_expired()`
    expect(await sql`select 1 from tickets where reservation_id = ${r.reservation_id}`).toHaveLength(1)
  })
  test('purge_rate_limits borra ventanas de más de 1 día', async () => {
    const key = 'purge:test:' + randomUUID()
    await sql`insert into rate_limits(key, window_start, count) values (${key}, now() - interval '2 days', 1), (${key}, now(), 1)`
    await sql`select purge_rate_limits()`
    const rows = await sql`select 1 from rate_limits where key = ${key}`
    expect(rows).toHaveLength(1)
    await sql`delete from rate_limits where key = ${key}`
  })
})

describe('infraestructura', () => {
  test('cron jobs y buckets', async () => {
    const jobs = await sql`select jobname, schedule from cron.job where jobname in ('release-expired', 'purge-rate-limits') order by jobname`
    expect(jobs.map((j) => j.jobname)).toEqual(['purge-rate-limits', 'release-expired'])
    expect(jobs.find((j) => j.jobname === 'release-expired')!.schedule).toBe('*/5 * * * *')
    const b = await sql`select id, public, file_size_limit from storage.buckets where id in ('proofs', 'public-assets') order by id`
    expect(b.map((x) => [x.id, x.public])).toEqual([['proofs', false], ['public-assets', true]])
    expect(Number(b[0].file_size_limit)).toBe(10485760)
  })
})
