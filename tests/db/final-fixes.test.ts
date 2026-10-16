import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { randomUUID } from 'node:crypto'
import { asUser, createTenant, createUser, sql, type Tx } from './helpers'

/* eslint-disable @typescript-eslint/no-explicit-any */
// Ronda final del plan 3 (migración 0021): comprobantes 'closed', expected_total por reservación,
// admin_export_tickets (llave number, sign), admin_update_contact ≤ 100 y admin_remove_member.
type Tenant = Awaited<ReturnType<typeof createTenant>>
type User = Awaited<ReturnType<typeof createUser>>

let a: Tenant, b: Tenant
let adminA: User, admin2A: User, adminB: User, sellerU: User
let s1: string

beforeAll(async () => {
  a = await createTenant()
  b = await createTenant()
  adminA = await createUser()
  admin2A = await createUser()
  adminB = await createUser()
  sellerU = await createUser()
  const ss = await sql`select id from sellers where tenant_id = ${a.tenantId} order by sort_order`
  s1 = ss[0].id
  await sql`insert into members(user_id, tenant_id, role) values (${adminA.id}, ${a.tenantId}, 'admin'), (${adminB.id}, ${b.tenantId}, 'admin')`
  await sql`insert into members(user_id, tenant_id, role, seller_id) values (${sellerU.id}, ${a.tenantId}, 'seller', ${s1})`
})

afterAll(async () => {
  await a.cleanup()
  await b.cleanup()
  for (const u of [adminA, admin2A, adminB, sellerU]) await u.cleanup()
  await sql.end()
})

const rndPhone = () => '76' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0')
const items = (...ns: number[]) => ns.map((n) => ({ number: n, sign: 0 }))
const J = (v: unknown) => sql.json(v as any)
const asOwner = (tx: Tx) => tx.unsafe('reset role')
let nextNumber = 100
const nums = (k: number) => Array.from({ length: k }, () => nextNumber++)

async function contact(t: Tenant, phone = rndPhone()) {
  const [c] = await sql`insert into contacts(tenant_id, phone, name, last_name) values (${t.tenantId}, ${phone}, 'Ana', 'López')
    on conflict (tenant_id, phone) do update set name = excluded.name returning id`
  return { contactId: c.id as string, phone }
}

/** Reserva de `numbers` para el contacto, con el estado y vencimiento dados. */
async function reserve(t: Tenant, contactId: string, numbers: number[], o: { status?: string; seller?: string | null; expiresAt?: Date | null } = {}) {
  const [r] = await sql`insert into reservations(tenant_id, raffle_id, contact_id, seller_id, folio, source, idempotency_key, expires_at)
    values (${t.tenantId}, ${t.raffleId}, ${contactId}, ${o.seller ?? null}, 'FINX000001', 't', ${randomUUID()}, ${o.expiresAt ?? null})
    returning id`
  for (const n of numbers) {
    await sql`insert into tickets(raffle_id, sign, number, tenant_id, reservation_id, contact_id, seller_id, status, paid_at)
      values (${t.raffleId}, 0, ${n}, ${t.tenantId}, ${r.id}, ${contactId}, ${o.seller ?? null}, ${o.status ?? 'reserved'},
              ${o.status === 'paid' ? new Date() : null})`
  }
  return r.id as string
}

async function proof(t: Tenant, contactId: string, status = 'pending', createdAt = new Date()) {
  const [p] = await sql`insert into payment_proofs(tenant_id, raffle_id, contact_id, storage_path, status, created_at)
    values (${t.tenantId}, ${t.raffleId}, ${contactId}, ${`${t.tenantId}/${randomUUID()}.jpg`}, ${status}, ${createdAt})
    returning id`
  return p.id as string
}

const proofRow = async (tx: Tx | typeof sql, id: string) =>
  (await tx`select status, reviewed_by, reviewed_at from payment_proofs where id = ${id}`)[0] as any

describe('comprobantes huérfanos → closed', () => {
  test('el check de status admite closed', async () => {
    const { contactId } = await contact(a)
    const id = await proof(a, contactId, 'closed')
    expect((await proofRow(sql, id)).status).toBe('closed')
  })

  test('admin_mark_paid de los boletos en revisión cierra los otros pendientes del contacto', async () => {
    const { contactId } = await contact(a)
    const [n1, n2] = nums(2)
    await reserve(a, contactId, [n1, n2], { status: 'in_review' })
    const p1 = await proof(a, contactId)
    const p2 = await proof(a, contactId)
    const r = await asUser(adminA.id, async (tx) => {
      await tx`select admin_mark_paid(${a.raffleId}, ${J(items(n1, n2))})`
      await asOwner(tx)
      return [await proofRow(tx, p1), await proofRow(tx, p2)]
    })
    for (const p of r) {
      expect(p.status).toBe('closed')
      expect(p.reviewed_by).toBe(adminA.id)
      expect(p.reviewed_at).toBeTruthy()
    }
  })

  test('admin_mark_paid parcial (quedan en revisión) no cierra', async () => {
    const { contactId } = await contact(a)
    const [n1, n2] = nums(2)
    await reserve(a, contactId, [n1, n2], { status: 'in_review' })
    const p1 = await proof(a, contactId)
    const st = await asUser(adminA.id, async (tx) => {
      await tx`select admin_mark_paid(${a.raffleId}, ${J(items(n1))})`
      await asOwner(tx)
      return (await proofRow(tx, p1)).status
    })
    expect(st).toBe('pending')
  })

  test('admin_release de los boletos en revisión cierra el pendiente; otro contacto no se toca', async () => {
    const c1 = await contact(a)
    const c2 = await contact(a)
    const [n1, n2] = nums(2)
    await reserve(a, c1.contactId, [n1], { status: 'in_review' })
    await reserve(a, c2.contactId, [n2], { status: 'in_review' })
    const p1 = await proof(a, c1.contactId)
    const p2 = await proof(a, c2.contactId)
    const r = await asUser(adminA.id, async (tx) => {
      await tx`select admin_release(${a.raffleId}, ${J(items(n1))}, 'prueba')`
      await asOwner(tx)
      return [await proofRow(tx, p1), await proofRow(tx, p2)]
    })
    expect(r[0].status).toBe('closed')
    expect(r[0].reviewed_by).toBe(adminA.id)
    expect(r[1].status).toBe('pending')
  })

  test('aprobar un comprobante cierra los otros pendientes del contacto (y solo si no quedan en revisión)', async () => {
    const { contactId } = await contact(a)
    const [n1, n2] = nums(2)
    await reserve(a, contactId, [n1, n2], { status: 'in_review' })
    const old = await proof(a, contactId, 'pending', new Date(Date.now() - 60_000))
    const recent = await proof(a, contactId)
    const r = await asUser(adminA.id, async (tx) => {
      // Aprobación parcial: queda n2 en revisión → el otro sigue pendiente.
      await tx`select admin_review_proof(${recent}, true, null, ${J(items(n1))})`
      await asOwner(tx)
      const afterPartial = (await proofRow(tx, old)).status
      return { afterPartial }
    })
    expect(r.afterPartial).toBe('pending')

    const r2 = await asUser(adminA.id, async (tx) => {
      await tx`select admin_review_proof(${recent}, true, null, null)`
      await asOwner(tx)
      return { approved: await proofRow(tx, recent), other: await proofRow(tx, old) }
    })
    expect(r2.approved.status).toBe('approved')
    expect(r2.other.status).toBe('closed')
    expect(r2.other.reviewed_by).toBe(adminA.id)
  })

  test('release_expired cierra el pendiente de un contacto sin boletos en revisión (revisor nulo)', async () => {
    const { contactId } = await contact(a)
    const [n1] = nums(1)
    await reserve(a, contactId, [n1], { status: 'reserved', expiresAt: new Date(Date.now() - 60_000) })
    const p = await proof(a, contactId)
    await sql`select release_expired()`
    const row = await proofRow(sql, p)
    expect(row.status).toBe('closed')
    expect(row.reviewed_by).toBeNull()
    expect(row.reviewed_at).toBeTruthy()
  })

  test('release_expired no cierra si el contacto conserva boletos en revisión', async () => {
    const { contactId } = await contact(a)
    const [n1, n2] = nums(2)
    await reserve(a, contactId, [n1], { status: 'reserved', expiresAt: new Date(Date.now() - 60_000) })
    await reserve(a, contactId, [n2], { status: 'in_review' })
    const p = await proof(a, contactId)
    await sql`select release_expired()`
    expect((await proofRow(sql, p)).status).toBe('pending')
  })

  test('lookup_tickets omite los closed; admin_list_proofs filtra closed; dashboard cuenta solo pending', async () => {
    const { contactId, phone } = await contact(a)
    const [n1] = nums(1)
    await reserve(a, contactId, [n1], { status: 'reserved' })
    await proof(a, contactId, 'closed')
    const rej = await proof(a, contactId, 'rejected')
    const r = (await sql`select lookup_tickets(${a.tenantId}, ${a.raffleId}, ${phone}, ${null}, ${'10.9.' + Math.floor(Math.random() * 250) + '.1'}) as r`)[0].r
    expect(r.proofs.map((p: any) => p.status)).toEqual(['rejected'])
    expect(rej).toBeTruthy()

    const out = await asUser(adminA.id, async (tx) => {
      const [{ l }] = await tx`select admin_list_proofs(${a.tenantId}, 'closed', 0, 200) as l`
      const [{ d }] = await tx`select admin_dashboard(${a.raffleId}) as d`
      await asOwner(tx)
      const [{ n }] = await tx`select count(*)::int as n from payment_proofs where raffle_id = ${a.raffleId} and status = 'pending'`
      return { l, d, pendingInDb: n }
    })
    expect(out.l.items.length).toBeGreaterThan(0)
    expect(out.l.items.every((p: any) => p.status === 'closed')).toBe(true)
    expect(out.d.pending_proofs).toBe(out.pendingInDb)
    await expect(asUser(adminA.id, (tx) => tx`select admin_list_proofs(${a.tenantId}, 'otro', 0, 10)`)).rejects.toThrow(/invalid_input/)
  })
})

describe('admin_list_proofs expected_total por reservación', () => {
  test('dos reservas de 1 boleto con paquetes {1:59, 2:100} → 118', async () => {
    const t = await createTenant()
    try {
      await sql`insert into raffle_price_packages(tenant_id, raffle_id, qty, total) values (${t.tenantId}, ${t.raffleId}, 2, 100)`
      const u = await createUser()
      try {
        await sql`insert into members(user_id, tenant_id, role) values (${u.id}, ${t.tenantId}, 'admin')`
        const { contactId } = await contact(t)
        await reserve(t, contactId, [1], { status: 'in_review' })
        await reserve(t, contactId, [2], { status: 'in_review' })
        await proof(t, contactId)
        const [{ two }] = await sql`select price_for(${t.raffleId}, 2) as two`
        expect(Number(two)).toBe(100)
        const l = await asUser(u.id, async (tx) => (await tx`select admin_list_proofs(${t.tenantId}, 'pending', 0, 10) as l`)[0].l)
        expect(Number(l.items[0].expected_total)).toBe(118)
      } finally {
        await u.cleanup()
      }
    } finally {
      await t.cleanup()
    }
  })
})

describe('admin_export_tickets', () => {
  let t: Tenant
  let u: User, su: User
  beforeAll(async () => {
    t = await createTenant({ totalTickets: 100 })
    u = await createUser()
    su = await createUser()
    const [s] = await sql`select id from sellers where tenant_id = ${t.tenantId} order by sort_order limit 1`
    await sql`insert into members(user_id, tenant_id, role) values (${u.id}, ${t.tenantId}, 'admin')`
    await sql`insert into members(user_id, tenant_id, role, seller_id) values (${su.id}, ${t.tenantId}, 'seller', ${s.id})`
    const { contactId } = await contact(t)
    await reserve(t, contactId, [1, 2, 3, 4, 5, 6, 7], { status: 'reserved', seller: s.id })
    await reserve(t, contactId, [8, 9, 10], { status: 'paid', seller: null })
  })
  afterAll(async () => {
    await t.cleanup()
    await u.cleanup()
    await su.cleanup()
  })

  const page = (uid: string, after: [number, number] | null, limit: number, filters: object = {}) =>
    asUser(uid, async (tx) =>
      (await tx`select admin_export_tickets(${t.raffleId}, ${J(filters)}, ${after?.[0] ?? null}, ${after?.[1] ?? null}, ${limit}) as r`)[0].r,
    )

  test('pagina por (number, sign) sin huecos ni repetidos; misma forma de item que admin_list_tickets', async () => {
    const seen: number[] = []
    let after: [number, number] | null = null
    for (let i = 0; i < 10; i++) {
      const r: any = await page(u.id, after, 3)
      expect(r.total).toBeUndefined()
      if (r.items.length === 0) break
      seen.push(...r.items.map((x: any) => x.number))
      const last = r.items[r.items.length - 1]
      after = [last.number, last.sign]
    }
    expect(seen).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])

    const list = await asUser(u.id, async (tx) => (await tx`select admin_list_tickets(${t.raffleId}, '{}'::jsonb, 0, 1) as r`)[0].r)
    const exp: any = await page(u.id, null, 1)
    expect(Object.keys(exp.items[0]).sort()).toEqual(Object.keys(list.items[0]).sort())
  })

  test('filtros y alcance de vendedor iguales a admin_list_tickets', async () => {
    const paid: any = await page(u.id, null, 1000, { status: 'paid' })
    expect(paid.items.map((x: any) => x.number)).toEqual([8, 9, 10])
    const mine: any = await page(su.id, null, 1000)
    expect(mine.items.map((x: any) => x.number)).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  test('validación: límite 1–1000, cursor completo, sin rol → forbidden', async () => {
    await expect(page(u.id, null, 1001)).rejects.toThrow(/invalid_input/)
    await expect(page(u.id, null, 0)).rejects.toThrow(/invalid_input/)
    await expect(
      asUser(u.id, (tx) => tx`select admin_export_tickets(${t.raffleId}, '{}'::jsonb, 5, null, 10)`),
    ).rejects.toThrow(/invalid_input/)
    await expect(page(adminB.id, null, 10)).rejects.toThrow(/forbidden/)
  })
})

describe('admin_update_contact ≤ 100', () => {
  test('nombre y apellido de 100 caracteres se aceptan; 101 → invalid_input', async () => {
    const { contactId } = await contact(a)
    const n100 = 'A'.repeat(100)
    const saved = await asUser(adminA.id, async (tx) => {
      await tx`select admin_update_contact(${contactId}, ${n100}, ${n100}, null)`
      await asOwner(tx)
      return (await tx`select name, last_name from contacts where id = ${contactId}`)[0]
    })
    expect(saved.name).toBe(n100)
    expect(saved.last_name).toBe(n100)
    await expect(asUser(adminA.id, (tx) => tx`select admin_update_contact(${contactId}, ${'A'.repeat(101)}, null, null)`)).rejects.toThrow(/invalid_input/)
    await expect(asUser(adminA.id, (tx) => tx`select admin_update_contact(${contactId}, 'Ana', ${'A'.repeat(101)}, null)`)).rejects.toThrow(/invalid_input/)
  })
})

describe('admin_remove_member', () => {
  const memberOf = async (uid: string, tenantId: string) =>
    (await sql`select id from members where user_id = ${uid} and tenant_id = ${tenantId}`)[0]?.id as string | undefined
  const detail = async (p: Promise<unknown>) => {
    try {
      await p
      return null
    } catch (e: any) {
      return { message: e.message as string, detail: e.detail as string | undefined }
    }
  }

  test('no puede quitarse a sí mismo ni al último admin; con dos admins sí quita al otro (audit)', async () => {
    const own = (await memberOf(adminA.id, a.tenantId))!
    expect(await detail(asUser(adminA.id, (tx) => tx`select admin_remove_member(${own})`))).toEqual({ message: 'invalid_input', detail: 'self' })

    // Un superadmin (sin fila de cliente) intenta quitar al único admin → last_admin.
    const sa = await createUser()
    try {
      await sql`insert into members(user_id, tenant_id, role) values (${sa.id}, null, 'superadmin')`
      expect(await detail(asUser(sa.id, (tx) => tx`select admin_remove_member(${own})`))).toEqual({ message: 'invalid_input', detail: 'last_admin' })
    } finally {
      await sa.cleanup()
    }

    await sql`insert into members(user_id, tenant_id, role) values (${admin2A.id}, ${a.tenantId}, 'admin')`
    const other = (await memberOf(admin2A.id, a.tenantId))!
    const r = await asUser(adminA.id, async (tx) => {
      await tx`select admin_remove_member(${other})`
      await asOwner(tx)
      const left = await tx`select id from members where id = ${other}`
      const audit = await tx`select * from audit_log where tenant_id = ${a.tenantId} and action = 'remove_member' and entity_id = ${other}`
      // Secuencial: ahora adminA es el último admin; ni él mismo ni otro admin pueden dejar al cliente sin admins.
      return { left: left.length, audit }
    })
    expect(r.left).toBe(0)
    expect(r.audit[0].user_id).toBe(adminA.id)
    expect(r.audit[0].data.role).toBe('admin')

    // Ambos admins intentan quitarse mutuamente (secuencial dentro de una transacción): el segundo falla.
    const seq = await asUser(adminA.id, async (tx) => {
      await tx`select admin_remove_member(${other})`
      await asOwner(tx)
      await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: admin2A.id, role: 'authenticated' })}, true)`
      await tx.unsafe('set local role authenticated')
      try {
        await tx`select admin_remove_member(${own})`
        return 'ok'
      } catch (e: any) {
        return e.message as string
      }
    })
    // admin2A ya no es miembro tras la primera baja → forbidden (nunca deja a A sin admin).
    expect(seq).toBe('forbidden')
    await sql`delete from members where id = ${other}`
  })

  test('vendedor (miembro) puede ser quitado por admin; admin de otro cliente → forbidden; superadmin/no existe → not_found', async () => {
    const sm = (await memberOf(sellerU.id, a.tenantId))!
    await expect(asUser(adminB.id, (tx) => tx`select admin_remove_member(${sm})`)).rejects.toThrow(/forbidden/)
    await expect(asUser(sellerU.id, (tx) => tx`select admin_remove_member(${sm})`)).rejects.toThrow(/forbidden|invalid_input/)
    const gone = await asUser(adminA.id, async (tx) => {
      await tx`select admin_remove_member(${sm})`
      await asOwner(tx)
      return (await tx`select id from members where id = ${sm}`).length
    })
    expect(gone).toBe(0)
    await expect(asUser(adminA.id, (tx) => tx`select admin_remove_member(${randomUUID()})`)).rejects.toThrow(/not_found/)
  })
})
