import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { randomUUID } from 'node:crypto'
import { asAnon, asUser, createTenant, createUser, sql, type Tx } from './helpers'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Tenant = Awaited<ReturnType<typeof createTenant>>
type User = Awaited<ReturnType<typeof createUser>>

const tenants: Tenant[] = []
const users: User[] = []
async function tenant() {
  const t = await createTenant()
  tenants.push(t)
  return t
}
async function user() {
  const u = await createUser()
  users.push(u)
  return u
}
const rndPhone = () => '77' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0')

let a: Tenant, b: Tenant
let adminA: User, adminB: User, sellerU: User, seller3U: User
let s1: string, s2: string, s3: string

beforeAll(async () => {
  a = await tenant()
  b = await tenant()
  adminA = await user()
  adminB = await user()
  sellerU = await user()
  seller3U = await user()
  const ss = await sql`select id from sellers where tenant_id = ${a.tenantId} order by sort_order`
  s1 = ss[0].id
  s2 = ss[1].id
  // Vendedor fuera de rotación: manual_reserve debe forzarlo (la rotación nunca lo elegiría).
  const [x] = await sql`insert into sellers(tenant_id, name, phone, in_rotation, sort_order)
    values (${a.tenantId}, 'Vendedor 3', '8990000003', false, 3) returning id`
  s3 = x.id
  await sql`insert into members(user_id, tenant_id, role) values (${adminA.id}, ${a.tenantId}, 'admin'), (${adminB.id}, ${b.tenantId}, 'admin')`
  await sql`insert into members(user_id, tenant_id, role, seller_id) values
    (${sellerU.id}, ${a.tenantId}, 'seller', ${s1}), (${seller3U.id}, ${a.tenantId}, 'seller', ${s3})`
})

afterAll(async () => {
  for (const t of tenants) await t.cleanup()
  for (const u of users) await u.cleanup()
  await sql.end()
})

/** Contacto (upsert por teléfono) + reserva + boletos con el estado dado. */
async function mk(t: Tenant, o: { numbers: number[]; status?: string; seller?: string | null; phone?: string; name?: string; source?: string | null }) {
  const phone = o.phone ?? rndPhone()
  const [c] = await sql`insert into contacts(tenant_id, phone, name, last_name) values (${t.tenantId}, ${phone}, ${o.name ?? 'Ana'}, 'López')
    on conflict (tenant_id, phone) do update set name = excluded.name returning id`
  const [r] = await sql`insert into reservations(tenant_id, raffle_id, contact_id, seller_id, folio, source, idempotency_key)
    values (${t.tenantId}, ${t.raffleId}, ${c.id}, ${o.seller ?? null}, 'ANAX000001', ${o.source ?? null}, ${randomUUID()}) returning id`
  for (const n of o.numbers) {
    await sql`insert into tickets(raffle_id, sign, number, tenant_id, reservation_id, contact_id, seller_id, status, paid_at)
      values (${t.raffleId}, 0, ${n}, ${t.tenantId}, ${r.id}, ${c.id}, ${o.seller ?? null}, ${o.status ?? 'reserved'},
              ${o.status === 'paid' ? new Date() : null})`
  }
  return { contactId: c.id as string, reservationId: r.id as string, phone }
}

const items = (...ns: number[]) => ns.map((n) => ({ number: n, sign: 0 }))
const J = (v: unknown) => sql.json(v as any)
/** Dentro de asUser: vuelve a postgres para verificar sin RLS (el rollback final deshace todo). */
const asOwner = (tx: Tx) => tx.unsafe('reset role')
const statusOf = async (tx: Tx, t: Tenant, n: number) =>
  (await tx`select status from tickets where raffle_id = ${t.raffleId} and number = ${n}`)[0]?.status ?? null

describe('validación de p_items', () => {
  test.each([
    ['no arreglo', { number: 1, sign: 0 }],
    ['vacío', []],
    ['signo 13', [{ number: 1, sign: 13 }]],
    ['número negativo', [{ number: -1, sign: 0 }]],
    ['número decimal', [{ number: 1.5, sign: 0 }]],
    ['número texto', [{ number: '1', sign: 0 }]],
    ['sin signo', [{ number: 1 }]],
    ['no objeto', [1]],
    ['duplicado', [{ number: 1, sign: 0 }, { number: 1, sign: 0 }]],
    ['1001 elementos', Array.from({ length: 1001 }, (_, i) => ({ number: i, sign: 0 }))],
  ])('%s → invalid_input', async (_n, v) => {
    await expect(asUser(adminA.id, (tx) => tx`select admin_mark_paid(${a.raffleId}, ${J(v)})`)).rejects.toThrow(/invalid_input/)
  })
})

describe('admin_mark_paid', () => {
  test('admin marca pagados → count, paid_at, audit_log; repetido no cuenta dos veces', async () => {
    await mk(a, { numbers: [1], status: 'reserved', seller: s1 })
    await mk(a, { numbers: [2], status: 'in_review', seller: s2 })
    const r = await asUser(adminA.id, async (tx) => {
      const [{ n }] = await tx`select admin_mark_paid(${a.raffleId}, ${J(items(1, 2, 999))}) as n`
      const [{ n: again }] = await tx`select admin_mark_paid(${a.raffleId}, ${J(items(1, 2))}) as n`
      await asOwner(tx)
      const tk = await tx`select number, status, paid_at from tickets where raffle_id = ${a.raffleId} and number in (1, 2) order by number`
      // Ambas llamadas van en la misma transacción (mismo now()): se desempata por count.
      const audit = await tx`select * from audit_log where tenant_id = ${a.tenantId} and action = 'mark_paid' order by created_at, (data->>'count')::int desc`
      return { n, again, tk, audit }
    })
    expect(r.n).toBe(2)
    expect(r.again).toBe(0)
    expect(r.tk.every((t: any) => t.status === 'paid' && t.paid_at)).toBe(true)
    expect(r.audit.length).toBeGreaterThanOrEqual(1)
    expect(r.audit[0].user_id).toBe(adminA.id)
    expect(r.audit[0].entity).toBe('raffle')
    expect(r.audit[0].entity_id).toBe(a.raffleId)
    expect(r.audit[0].data.count).toBe(2)
  })

  test('admin de A sobre la rifa de B → forbidden, sin cambios', async () => {
    await mk(b, { numbers: [3] })
    await expect(asUser(adminA.id, (tx) => tx`select admin_mark_paid(${b.raffleId}, ${J(items(3))})`)).rejects.toThrow(/forbidden/)
    expect(await statusOf(sql as any, b, 3)).toBe('reserved')
  })

  test('rifa inexistente → not_found', async () => {
    await expect(asUser(adminA.id, (tx) => tx`select admin_mark_paid(${randomUUID()}, ${J(items(3))})`)).rejects.toThrow(/not_found/)
  })

  test('vendedor: su boleto ok; de otro vendedor forbidden; mezcla forbidden sin efecto parcial', async () => {
    await mk(a, { numbers: [4], seller: s1 })
    await mk(a, { numbers: [5], seller: s2 })
    const n = await asUser(sellerU.id, async (tx) => (await tx`select admin_mark_paid(${a.raffleId}, ${J(items(4))}) as n`)[0].n)
    expect(n).toBe(1)
    await expect(asUser(sellerU.id, (tx) => tx`select admin_mark_paid(${a.raffleId}, ${J(items(5))})`)).rejects.toThrow(/forbidden/)
    const after = await asUser(sellerU.id, async (tx) => {
      const err = await tx.savepoint((sp) => sp`select admin_mark_paid(${a.raffleId}, ${J(items(4, 5))})`).then(() => null, (e) => e.message)
      await asOwner(tx)
      return { err, s4: await statusOf(tx, a, 4), s5: await statusOf(tx, a, 5) }
    })
    expect(after).toEqual({ err: 'forbidden', s4: 'reserved', s5: 'reserved' })
  })

  test('usuario sin membresía → forbidden', async () => {
    const u = await user()
    await expect(asUser(u.id, (tx) => tx`select admin_mark_paid(${a.raffleId}, ${J(items(4))})`)).rejects.toThrow(/forbidden/)
  })
})

describe('admin_release', () => {
  test('con motivo → released_tickets con released_by = admin; audit_log', async () => {
    await mk(a, { numbers: [10, 11], status: 'in_review', seller: s1 })
    const r = await asUser(adminA.id, async (tx) => {
      const [{ n }] = await tx`select admin_release(${a.raffleId}, ${J(items(10, 11, 998))}, 'No pagó') as n`
      await asOwner(tx)
      const rel = await tx`select number, released_by, reason, status from released_tickets where raffle_id = ${a.raffleId} and number in (10, 11)`
      const left = await tx`select count(*)::int as c from tickets where raffle_id = ${a.raffleId} and number in (10, 11)`
      const [audit] = await tx`select data from audit_log where tenant_id = ${a.tenantId} and action = 'release'`
      return { n, rel, left: left[0].c, audit }
    })
    expect(r.n).toBe(2)
    expect(r.left).toBe(0)
    expect(r.rel).toHaveLength(2)
    expect(r.rel.every((x: any) => x.released_by === adminA.id && x.reason === 'No pagó' && x.status === 'in_review')).toBe(true)
    expect(r.audit.data.count).toBe(2)
  })

  test('sin motivo o motivo > 200 → invalid_input', async () => {
    await mk(a, { numbers: [12] })
    for (const reason of [null, '', '   ', 'x'.repeat(201)]) {
      await expect(asUser(adminA.id, (tx) => tx`select admin_release(${a.raffleId}, ${J(items(12))}, ${reason})`)).rejects.toThrow(/invalid_input/)
    }
  })

  test('boleto pagado → ticket_paid y nada liberado', async () => {
    await mk(a, { numbers: [13], status: 'paid' })
    await mk(a, { numbers: [14] })
    await expect(asUser(adminA.id, (tx) => tx`select admin_release(${a.raffleId}, ${J(items(14, 13))}, 'x')`)).rejects.toThrow(/ticket_paid/)
    expect(await statusOf(sql as any, a, 14)).toBe('reserved')
  })

  test('vendedor no puede liberar', async () => {
    await mk(a, { numbers: [15], seller: s1 })
    await expect(asUser(sellerU.id, (tx) => tx`select admin_release(${a.raffleId}, ${J(items(15))}, 'x')`)).rejects.toThrow(/forbidden/)
  })
})

describe('admin_reassign', () => {
  test('admin reasigna a un contacto nuevo del tenant de la rifa', async () => {
    await mk(a, { numbers: [20, 21] })
    const phone = rndPhone()
    const r = await asUser(adminA.id, async (tx) => {
      const [{ n }] = await tx`select admin_reassign(${a.raffleId}, ${J(items(20, 21))}, ${'(' + phone.slice(0, 3) + ') ' + phone.slice(3)}, 'Luis', 'Mora', 'jalisco') as n`
      await asOwner(tx)
      const [c] = await tx`select id, name, last_name, state, tenant_id from contacts where phone = ${phone}`
      const tk = await tx`select contact_id from tickets where raffle_id = ${a.raffleId} and number in (20, 21)`
      const [audit] = await tx`select data::text as d from audit_log where tenant_id = ${a.tenantId} and action = 'reassign'`
      return { n, c, tk, audit }
    })
    expect(r.n).toBe(2)
    expect(r.c).toMatchObject({ name: 'Luis', last_name: 'Mora', state: 'JALISCO', tenant_id: a.tenantId })
    expect(r.tk.every((t: any) => t.contact_id === r.c.id)).toBe(true)
    expect(r.audit.d).not.toContain(phone)
    expect(r.audit.d).not.toContain('Luis')
  })

  test('teléfono inválido o sin nombre → invalid_input; vendedor → forbidden', async () => {
    await mk(a, { numbers: [22], seller: s1 })
    await expect(asUser(adminA.id, (tx) => tx`select admin_reassign(${a.raffleId}, ${J(items(22))}, '123', 'Luis', null, null)`)).rejects.toThrow(/invalid_input/)
    await expect(asUser(adminA.id, (tx) => tx`select admin_reassign(${a.raffleId}, ${J(items(22))}, ${rndPhone()}, ' ', null, null)`)).rejects.toThrow(/invalid_input/)
    await expect(asUser(sellerU.id, (tx) => tx`select admin_reassign(${a.raffleId}, ${J(items(22))}, ${rndPhone()}, 'Luis', null, null)`)).rejects.toThrow(/forbidden/)
  })
})

describe('admin_comment', () => {
  test('admin comenta y borra; vendedor solo los suyos; > 500 invalid_input', async () => {
    await mk(a, { numbers: [30], status: 'paid', seller: s1 })
    await mk(a, { numbers: [31], seller: s2 })
    const r = await asUser(adminA.id, async (tx) => {
      const [{ n }] = await tx`select admin_comment(${a.raffleId}, ${J(items(30, 31))}, 'Pagó en efectivo') as n`
      await asOwner(tx)
      const c1 = await tx`select admin_comment from tickets where raffle_id = ${a.raffleId} and number in (30, 31)`
      await tx`set local role authenticated`
      await tx`select admin_comment(${a.raffleId}, ${J(items(30))}, '')`
      await asOwner(tx)
      const [c2] = await tx`select admin_comment from tickets where raffle_id = ${a.raffleId} and number = 30`
      const [audit] = await tx`select count(*)::int as c from audit_log where tenant_id = ${a.tenantId} and action = 'comment'`
      return { n, c1, c2, audit }
    })
    expect(r.n).toBe(2)
    expect(r.c1.every((x: any) => x.admin_comment === 'Pagó en efectivo')).toBe(true)
    expect(r.c2.admin_comment).toBeNull()
    expect(r.audit.c).toBe(2)
    const n = await asUser(sellerU.id, async (tx) => (await tx`select admin_comment(${a.raffleId}, ${J(items(30))}, 'ok') as n`)[0].n)
    expect(n).toBe(1)
    await expect(asUser(sellerU.id, (tx) => tx`select admin_comment(${a.raffleId}, ${J(items(31))}, 'ok')`)).rejects.toThrow(/forbidden/)
    await expect(asUser(adminA.id, (tx) => tx`select admin_comment(${a.raffleId}, ${J(items(30))}, ${'x'.repeat(501)})`)).rejects.toThrow(/invalid_input/)
  })
})

describe('admin_manual_reserve', () => {
  const payload = (o: Record<string, unknown> = {}) => ({
    raffle_id: a.raffleId, tenant_id: a.tenantId, phone: rndPhone(), name: 'Pedro', last_name: 'Ruiz',
    state: null, numbers: [40, 41], sign: null, source: 'v', idempotency_key: randomUUID(), ...o,
  })

  test('vendedor → reserva con su seller_id, sin tocar rate_limits; audit_log', async () => {
    const p = payload()
    const r = await asUser(seller3U.id, async (tx) => {
      const [{ res }] = await tx`select admin_manual_reserve(${J(p)}) as res`
      await asOwner(tx)
      const [rv] = await tx`select seller_id from reservations where id = ${res.reservation_id}`
      const tk = await tx`select seller_id from tickets where reservation_id = ${res.reservation_id}`
      const [rl] = await tx`select count(*)::int as c from rate_limits where key = ${'reserve:phone:' + a.tenantId + ':' + p.phone}`
      const [audit] = await tx`select entity, entity_id, data from audit_log where tenant_id = ${a.tenantId} and action = 'manual_reserve'`
      return { res, rv, tk, rl: rl.c, audit }
    })
    expect(r.res.ok).toEqual([40, 41])
    expect(r.rv.seller_id).toBe(s3)
    expect(r.tk.every((t: any) => t.seller_id === s3)).toBe(true)
    expect(r.rl).toBe(0)
    expect(r.audit.entity).toBe('raffle')
    expect(r.audit.data.reservation_id).toBe(r.res.reservation_id)
  })

  test('admin sin tenant_id en el payload → se toma de la rifa', async () => {
    const p: Record<string, unknown> = payload({ numbers: [42] })
    delete p.tenant_id
    const res = await asUser(adminA.id, async (tx) => (await tx`select admin_manual_reserve(${J(p)}) as res`)[0].res)
    expect(res.ok).toEqual([42])
  })

  test('nunca reemplaza: tomados → rejected aunque replace_taken_numbers sea true (y no_replace:false del cliente se ignora)', async () => {
    await mk(a, { numbers: [60] })
    const [{ s }] = await sql`select settings->'replace_taken_numbers' as s from tenants where id = ${a.tenantId}`
    expect(s === null || s === true).toBe(true)
    const res = await asUser(adminA.id, async (tx) =>
      (await tx`select admin_manual_reserve(${J(payload({ numbers: [60, 61], no_replace: false }))}) as res`)[0].res)
    expect(res.ok).toEqual([61])
    expect(res.replaced).toEqual([])
    expect(res.rejected).toEqual([60])
    expect(res.total).toBe(59)
  })

  test('todos tomados → nada apartado, sin reserva', async () => {
    await mk(a, { numbers: [62] })
    const res = await asUser(adminA.id, async (tx) => (await tx`select admin_manual_reserve(${J(payload({ numbers: [62] }))}) as res`)[0].res)
    expect(res).toMatchObject({ reservation_id: null, ok: [], replaced: [], rejected: [62] })
  })

  test('tenant_id distinto al de la rifa → forbidden; admin de otro tenant → forbidden', async () => {
    await expect(asUser(adminA.id, (tx) => tx`select admin_manual_reserve(${J(payload({ tenant_id: b.tenantId }))})`)).rejects.toThrow(/forbidden/)
    await expect(asUser(adminB.id, (tx) => tx`select admin_manual_reserve(${J(payload())})`)).rejects.toThrow(/forbidden/)
  })
})

describe('admin_review_proof', () => {
  async function proofCase(o: { numbers: number[]; seller?: string }) {
    const m = await mk(a, { numbers: o.numbers, status: 'in_review', seller: o.seller ?? s1 })
    const [p] = await sql`insert into payment_proofs(tenant_id, raffle_id, contact_id, storage_path)
      values (${a.tenantId}, ${a.raffleId}, ${m.contactId}, ${a.tenantId + '/' + a.raffleId + '/x.jpg'}) returning id`
    return { ...m, proofId: p.id as string }
  }

  test('aprobar → boletos paid, proof approved', async () => {
    const c = await proofCase({ numbers: [50, 51] })
    const r = await asUser(adminA.id, async (tx) => {
      const [{ res }] = await tx`select admin_review_proof(${c.proofId}, true, null) as res`
      await asOwner(tx)
      const [p] = await tx`select status, reviewed_by, reviewed_at from payment_proofs where id = ${c.proofId}`
      const tk = await tx`select status, paid_at from tickets where reservation_id = ${c.reservationId}`
      const [audit] = await tx`select entity, entity_id from audit_log where tenant_id = ${a.tenantId} and action = 'review_proof'`
      return { res, p, tk, audit }
    })
    expect(r.res).toEqual({ paid: 2, returned: 0 })
    expect(r.p.status).toBe('approved')
    expect(r.p.reviewed_by).toBe(adminA.id)
    expect(r.tk.every((t: any) => t.status === 'paid' && t.paid_at)).toBe(true)
    expect(r.audit).toEqual({ entity: 'payment_proof', entity_id: c.proofId })
  })

  test('aprobar solo p_items', async () => {
    const c = await proofCase({ numbers: [52, 53] })
    const r = await asUser(adminA.id, async (tx) => {
      const [{ res }] = await tx`select admin_review_proof(${c.proofId}, true, null, ${J(items(52))}) as res`
      await asOwner(tx)
      return { res, s52: await statusOf(tx, a, 52), s53: await statusOf(tx, a, 53) }
    })
    expect(r).toEqual({ res: { paid: 1, returned: 0 }, s52: 'paid', s53: 'in_review' })
  })

  test('rechazar → proof rejected, boletos reserved, expires_at ≈ now()+60 min', async () => {
    const c = await proofCase({ numbers: [54, 55] })
    await expect(asUser(adminA.id, (tx) => tx`select admin_review_proof(${c.proofId}, false, null)`)).rejects.toThrow(/invalid_input/)
    const r = await asUser(adminA.id, async (tx) => {
      const [{ res }] = await tx`select admin_review_proof(${c.proofId}, false, 'Comprobante ilegible') as res`
      await asOwner(tx)
      const [p] = await tx`select status, reject_reason from payment_proofs where id = ${c.proofId}`
      const tk = await tx`select status from tickets where reservation_id = ${c.reservationId}`
      const [rv] = await tx`select expires_at > now() + interval '59 minutes' and expires_at < now() + interval '61 minutes' as ok
        from reservations where id = ${c.reservationId}`
      return { res, p, tk, ok: rv.ok }
    })
    expect(r.res).toEqual({ paid: 0, returned: 2 })
    expect(r.p).toEqual({ status: 'rejected', reject_reason: 'Comprobante ilegible' })
    expect(r.tk.every((t: any) => t.status === 'reserved')).toBe(true)
    expect(r.ok).toBe(true)
  })

  test('rifa sin vencimiento → expires_at null al rechazar', async () => {
    const c = await proofCase({ numbers: [56] })
    const r = await asUser(adminA.id, async (tx) => {
      await asOwner(tx)
      await tx`update raffles set reservation_minutes = null where id = ${a.raffleId}`
      await tx`set local role authenticated`
      await tx`select admin_review_proof(${c.proofId}, false, 'x')`
      await asOwner(tx)
      return (await tx`select expires_at from reservations where id = ${c.reservationId}`)[0].expires_at
    })
    expect(r).toBeNull()
  })

  test('revisar dos veces → invalid_input; inexistente → not_found', async () => {
    const c = await proofCase({ numbers: [57] })
    await expect(asUser(adminA.id, async (tx) => {
      await tx`select admin_review_proof(${c.proofId}, true, null)`
      await tx`select admin_review_proof(${c.proofId}, false, 'x')`
    })).rejects.toThrow(/invalid_input/)
    await expect(asUser(adminA.id, (tx) => tx`select admin_review_proof(${randomUUID()}, true, null)`)).rejects.toThrow(/not_found/)
  })

  test('vendedor: comprobante de su cliente ok; de otro vendedor forbidden; admin de B forbidden', async () => {
    const own = await proofCase({ numbers: [58], seller: s1 })
    const other = await proofCase({ numbers: [59], seller: s2 })
    const res = await asUser(sellerU.id, async (tx) => (await tx`select admin_review_proof(${own.proofId}, true, null) as res`)[0].res)
    expect(res).toEqual({ paid: 1, returned: 0 })
    await expect(asUser(sellerU.id, (tx) => tx`select admin_review_proof(${other.proofId}, true, null)`)).rejects.toThrow(/forbidden/)
    await expect(asUser(adminB.id, (tx) => tx`select admin_review_proof(${own.proofId}, true, null)`)).rejects.toThrow(/forbidden/)
  })
})

describe('lecturas', () => {
  let c: Tenant
  let cAdmin: User, cSeller: User
  let cs1: string, cs2: string
  let phonePaid: string

  beforeAll(async () => {
    c = await tenant()
    cAdmin = await user()
    cSeller = await user()
    const ss = await sql`select id from sellers where tenant_id = ${c.tenantId} order by sort_order`
    cs1 = ss[0].id
    cs2 = ss[1].id
    await sql`insert into members(user_id, tenant_id, role) values (${cAdmin.id}, ${c.tenantId}, 'admin')`
    await sql`insert into members(user_id, tenant_id, role, seller_id) values (${cSeller.id}, ${c.tenantId}, 'seller', ${cs1})`
    phonePaid = '8991234567'
    await mk(c, { numbers: [100, 101], status: 'paid', seller: cs1, phone: phonePaid, name: 'Carla', source: 'f' })
    const m = await mk(c, { numbers: [200], status: 'reserved', seller: cs2, name: 'Mario', source: 't' })
    await sql`insert into payment_proofs(tenant_id, raffle_id, contact_id, storage_path)
      values (${c.tenantId}, ${c.raffleId}, ${m.contactId}, 'p/200.jpg')`
  })

  test('dashboard admin: 2 pagados + 1 apartado → confirmed 118, pending 59, free total-3', async () => {
    const d = await asUser(cAdmin.id, async (tx) => (await tx`select admin_dashboard(${c.raffleId}) as d`)[0].d)
    expect(d).toMatchObject({ total: 1000, paid: 2, in_review: 0, reserved: 1, free: 997, confirmed_amount: 118, pending_amount: 59, pending_proofs: 1 })
    expect(d.by_seller).toEqual(expect.arrayContaining([
      { seller_id: cs1, name: 'Vendedor 1', reserved: 0, paid: 2 },
      { seller_id: cs2, name: 'Vendedor 2', reserved: 1, paid: 0 },
    ]))
    expect(d.by_source).toEqual(expect.arrayContaining([{ source: 'f', count: 2 }, { source: 't', count: 1 }]))
  })

  test('dashboard vendedor: solo sus boletos; otro tenant forbidden', async () => {
    const d = await asUser(cSeller.id, async (tx) => (await tx`select admin_dashboard(${c.raffleId}) as d`)[0].d)
    expect(d).toMatchObject({ total: 1000, paid: 2, reserved: 0, free: 997, confirmed_amount: 118, pending_amount: 0, pending_proofs: 0 })
    expect(d.by_seller).toEqual([{ seller_id: cs1, name: 'Vendedor 1', reserved: 0, paid: 2 }])
    await expect(asUser(adminA.id, (tx) => tx`select admin_dashboard(${c.raffleId})`)).rejects.toThrow(/forbidden/)
  })

  test('list_tickets: q teléfono, q número, filtros, vendedor ve solo los suyos', async () => {
    const r = await asUser(cAdmin.id, async (tx) => {
      const [{ x: byPhone }] = await tx`select admin_list_tickets(${c.raffleId}, ${J({ q: '899 123 4567' })}, 0, 50) as x`
      const [{ x: byNum }] = await tx`select admin_list_tickets(${c.raffleId}, ${J({ q: '200' })}, 0, 50) as x`
      const [{ x: byName }] = await tx`select admin_list_tickets(${c.raffleId}, ${J({ q: 'carl' })}, 0, 50) as x`
      const [{ x: byStatus }] = await tx`select admin_list_tickets(${c.raffleId}, ${J({ status: 'reserved' })}, 0, 50) as x`
      const [{ x: page }] = await tx`select admin_list_tickets(${c.raffleId}, ${J({})}, 1, 1) as x`
      return { byPhone, byNum, byName, byStatus, page }
    })
    expect(r.byPhone.total).toBe(2)
    expect(r.byPhone.items.map((i: any) => i.number)).toEqual([100, 101])
    expect(r.byPhone.items[0]).toMatchObject({
      sign: 0, status: 'paid', name: 'Carla', last_name: 'López', phone: phonePaid, seller_id: cs1,
      seller_name: 'Vendedor 1', source: 'f', folio: 'ANAX000001', extra_numbers: [], admin_comment: null,
    })
    expect(r.byPhone.items[0].reservation_id).toBeTruthy()
    expect(r.byPhone.items[0].contact_id).toBeTruthy()
    expect(r.byNum.items.map((i: any) => i.number)).toEqual([200])
    expect(r.byName.items.map((i: any) => i.number)).toEqual([100, 101])
    expect(r.byStatus.items.map((i: any) => i.number)).toEqual([200])
    expect(r.page).toMatchObject({ total: 3 })
    expect(r.page.items.map((i: any) => i.number)).toEqual([101])

    const s = await asUser(cSeller.id, async (tx) => (await tx`select admin_list_tickets(${c.raffleId}, ${J({})}, 0, 50) as x`)[0].x)
    expect(s.total).toBe(2)
    expect(s.items.map((i: any) => i.number)).toEqual([100, 101])
    await expect(asUser(cAdmin.id, (tx) => tx`select admin_list_tickets(${c.raffleId}, ${J({})}, 0, 201)`)).rejects.toThrow(/invalid_input/)
    await expect(asUser(cAdmin.id, (tx) => tx`select admin_list_tickets(${c.raffleId}, ${J({ status: 'x' })}, 0, 10)`)).rejects.toThrow(/invalid_input/)
    await expect(asUser(adminA.id, (tx) => tx`select admin_list_tickets(${c.raffleId}, ${J({})}, 0, 10)`)).rejects.toThrow(/forbidden/)
  })

  test('list_proofs: admin ve todos con boletos y expected_total; vendedor filtrado; otro tenant forbidden', async () => {
    const x = await asUser(cAdmin.id, async (tx) => (await tx`select admin_list_proofs(${c.tenantId}, 'pending', 0, 50) as x`)[0].x)
    expect(x.total).toBe(1)
    expect(x.items[0]).toMatchObject({
      raffle_id: c.raffleId, raffle_code: 'T001', name: 'Mario', last_name: 'López', storage_path: 'p/200.jpg',
      status: 'pending', reject_reason: null, tickets: [{ number: 200, sign: 0, status: 'reserved' }], expected_total: 0,
    })
    expect(x.items[0].phone).toMatch(/^\d{10}$/)
    const none = await asUser(cAdmin.id, async (tx) => (await tx`select admin_list_proofs(${c.tenantId}, 'approved', 0, 50) as x`)[0].x)
    expect(none).toEqual({ items: [], total: 0 })
    const s = await asUser(cSeller.id, async (tx) => (await tx`select admin_list_proofs(${c.tenantId}, null, 0, 50) as x`)[0].x)
    expect(s.total).toBe(0)
    await expect(asUser(adminA.id, (tx) => tx`select admin_list_proofs(${c.tenantId}, null, 0, 50)`)).rejects.toThrow(/forbidden/)
  })

  test('list_proofs: expected_total = price_for de los boletos in_review', async () => {
    const m = await mk(c, { numbers: [300, 301], status: 'in_review', seller: cs1 })
    await sql`insert into payment_proofs(tenant_id, raffle_id, contact_id, storage_path) values (${c.tenantId}, ${c.raffleId}, ${m.contactId}, 'p/300.jpg')`
    const s = await asUser(cSeller.id, async (tx) => (await tx`select admin_list_proofs(${c.tenantId}, 'pending', 0, 50) as x`)[0].x)
    expect(s.total).toBe(1)
    expect(s.items[0].expected_total).toBe(118)
    expect(s.items[0].tickets).toEqual([{ number: 300, sign: 0, status: 'in_review' }, { number: 301, sign: 0, status: 'in_review' }])
  })
})

describe('privilegios', () => {
  test('anon no puede ejecutar admin_*', async () => {
    await expect(asAnon((tx) => tx`select admin_dashboard(${a.raffleId})`)).rejects.toThrow(/permission denied/)
    await expect(asAnon((tx) => tx`select admin_mark_paid(${a.raffleId}, ${J(items(1))})`)).rejects.toThrow(/permission denied/)
  })
})
