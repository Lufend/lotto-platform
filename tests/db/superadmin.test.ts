import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { randomUUID } from 'node:crypto'
import { asUser, createTenant, createUser, sql, type Tx } from './helpers'
import { normalizeDomainInput } from '@/lib/tenant'

// 0024: is_superadmin(), super_* (clientes, dominios, miembros, métricas) y bloqueo de escrituras admin_*
// para miembros de un cliente suspendido (el superadmin de plataforma nunca se bloquea).

/* eslint-disable @typescript-eslint/no-explicit-any */
type Tenant = Awaited<ReturnType<typeof createTenant>>
type User = Awaited<ReturnType<typeof createUser>>

const J = (v: unknown) => sql.json(v as any)

let a: Tenant, b: Tenant
let superU: User, adminA: User, sellerA: User, adminB: User, outsider: User
const users: User[] = []
let sellerId: string, sellerMemberId: string, contactId: string, coverId: string, accountId: string, proofId: string

/** Cambia el usuario del JWT dentro de la misma transacción (rol authenticated). */
async function switchUser(tx: Tx, userId: string) {
  await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: 'authenticated' })}, true)`
}

/** Ejecuta `fn` en un savepoint y devuelve el error (message/detail/code) o null si no falló. */
async function errIn(tx: Tx, fn: (sp: Tx) => Promise<unknown>): Promise<{ message: string; detail: string | null; code: string } | null> {
  try {
    await tx.savepoint(async (sp) => {
      await fn(sp as unknown as Tx)
    })
    return null
  } catch (e: any) {
    return { message: e.message, detail: e.detail ?? null, code: e.code }
  }
}

async function errOf(p: Promise<unknown>) {
  try {
    await p
    return null
  } catch (e: any) {
    return { message: e.message as string, detail: (e.detail ?? null) as string | null }
  }
}

beforeAll(async () => {
  a = await createTenant()
  b = await createTenant()
  superU = await createUser()
  adminA = await createUser()
  sellerA = await createUser()
  adminB = await createUser()
  outsider = await createUser()
  users.push(superU, adminA, sellerA, adminB, outsider)
  await sql`insert into members(user_id, tenant_id, role) values (${superU.id}, null, 'superadmin')`
  await sql`insert into members(user_id, tenant_id, role) values (${adminA.id}, ${a.tenantId}, 'admin'), (${adminB.id}, ${b.tenantId}, 'admin')`
  const [s] = await sql`select id from sellers where tenant_id = ${a.tenantId} order by sort_order limit 1`
  sellerId = s.id
  const [m] = await sql`insert into members(user_id, tenant_id, role, seller_id) values (${sellerA.id}, ${a.tenantId}, 'seller', ${sellerId}) returning id`
  sellerMemberId = m.id
  const [c] = await sql`insert into contacts(tenant_id, phone, name) values (${a.tenantId}, '7700000001', 'Ana') returning id`
  contactId = c.id
  const [cv] = await sql`insert into covers(tenant_id, image_url) values (${a.tenantId}, 'https://x.test/c.jpg') returning id`
  coverId = cv.id
  const [pa] = await sql`insert into payment_accounts(tenant_id, type) values (${a.tenantId}, 'oxxo') returning id`
  accountId = pa.id
  const [r] = await sql`insert into reservations(tenant_id, raffle_id, contact_id, seller_id, folio, idempotency_key)
    values (${a.tenantId}, ${a.raffleId}, ${contactId}, ${sellerId}, 'SUPA000001', ${randomUUID()}) returning id`
  await sql`insert into tickets(raffle_id, sign, number, tenant_id, reservation_id, contact_id, seller_id, status)
    values (${a.raffleId}, 0, 5, ${a.tenantId}, ${r.id}, ${contactId}, ${sellerId}, 'in_review'),
           (${a.raffleId}, 0, 6, ${a.tenantId}, ${r.id}, ${contactId}, ${sellerId}, 'paid')`
  const [p] = await sql`insert into payment_proofs(tenant_id, raffle_id, contact_id, storage_path)
    values (${a.tenantId}, ${a.raffleId}, ${contactId}, ${a.tenantId + '/p.jpg'}) returning id`
  proofId = p.id
})

afterAll(async () => {
  for (const t of [a, b]) await t?.cleanup()
  for (const u of users) await u.cleanup()
  await sql.end()
})

const SUPER_CALLS: [string, (tx: Tx) => Promise<unknown>][] = [
  ['super_list_tenants', (tx) => tx`select super_list_tenants(null, null, 0, 10)`],
  ['super_create_tenant', (tx) => tx`select super_create_tenant('zz-nope', 'Nope', 'zz-nope.test', null)`],
  ['super_set_tenant_status', (tx) => tx`select super_set_tenant_status(${a.tenantId}, 'suspended')`],
  ['super_add_domain', (tx) => tx`select super_add_domain(${a.tenantId}, 'zz-nope.test')`],
  ['super_remove_domain', (tx) => tx`select super_remove_domain(${randomUUID()})`],
  ['super_set_primary_domain', (tx) => tx`select super_set_primary_domain(${randomUUID()})`],
  ['super_mark_domain_verified', (tx) => tx`select super_mark_domain_verified(${randomUUID()}, true)`],
  ['super_metrics', (tx) => tx`select super_metrics()`],
  ['super_add_member', (tx) => tx`select super_add_member(${a.tenantId}, ${outsider.id}, 'admin')`],
  ['super_get_tenant', (tx) => tx`select super_get_tenant(${a.tenantId})`],
]

describe('is_superadmin y acceso', () => {
  test('is_superadmin solo para el superadmin de plataforma', async () => {
    const q = (u: User) => asUser(u.id, async (tx) => (await tx`select is_superadmin() as r`)[0].r)
    expect(await q(superU)).toBe(true)
    expect(await q(adminA)).toBe(false)
    expect(await q(sellerA)).toBe(false)
    expect(await q(outsider)).toBe(false)
  })

  test.each(SUPER_CALLS)('%s: no superadmin → forbidden', async (_name, call) => {
    for (const u of [adminA, sellerA, outsider]) {
      await expect(asUser(u.id, call)).rejects.toThrow(/forbidden/)
    }
  })
})

describe('super_create_tenant', () => {
  test('crea cliente activo con dominio primario normalizado sin verificar y auditoría', async () => {
    const slug = `zz-${randomUUID().slice(0, 8)}`
    const res = await asUser(superU.id, async (tx) => {
      const [{ id }] = await tx`select super_create_tenant(${slug}, ' Rifas Nuevas ', ${'HTTPS://WWW.' + slug.toUpperCase() + '.Test:443/admin'}, '#AA00ff') as id`
      const [t] = await tx`select slug, name, status, brand_color, settings from tenants where id = ${id}`
      const d = await tx`select domain, is_primary, verified_at from tenant_domains where tenant_id = ${id}`
      const log = await tx`select action, user_id from audit_log where tenant_id = ${id}`
      return { id, t, d, log }
    })
    expect(res.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(res.t).toEqual({ slug, name: 'Rifas Nuevas', status: 'active', brand_color: '#AA00ff', settings: {} })
    expect(res.d).toEqual([{ domain: `${slug}.test`, is_primary: true, verified_at: null }])
    expect(res.log).toEqual([{ action: 'super_create_tenant', user_id: superU.id }])
  })

  test('slug/dominio repetidos o inválidos → invalid_input con DETAIL, sin filas sobrantes', async () => {
    const [aT] = await sql`select slug from tenants where id = ${a.tenantId}`
    const slug = `zz-${randomUUID().slice(0, 8)}`
    const res = await asUser(superU.id, async (tx) => {
      const cases: [string, string, string, string | null][] = [
        [aT.slug, 'X', `${slug}.test`, null], // slug repetido
        [slug, 'X', `https://${aT.slug}.TEST/`, null], // dominio repetido (normalizado)
        ['AB', 'X', `${slug}.test`, null],
        ['ab_c', 'X', `${slug}.test`, null],
        ['a'.repeat(41), 'X', `${slug}.test`, null],
        [slug, 'X', 'sin-punto', null],
        [slug, 'X', 'ri fas.mx', null],
        [slug, '', `${slug}.test`, null],
        [slug, 'X', `${slug}.test`, 'rojo'],
      ]
      const out = []
      for (const [s, n, d, c] of cases) out.push(await errIn(tx, (sp) => sp`select super_create_tenant(${s}, ${n}, ${d}, ${c})`))
      const leftovers = await tx`select 1 from tenants where slug = ${slug}
        union all select 1 from tenant_domains where domain = ${slug + '.test'}`
      return { out, leftovers }
    })
    expect(res.out.map((e) => e && `${e.message}:${e.detail}`)).toEqual([
      'invalid_input:slug', 'invalid_input:domain', 'invalid_input:slug', 'invalid_input:slug', 'invalid_input:slug',
      'invalid_input:domain', 'invalid_input:domain', 'invalid_input:name', 'invalid_input:brand_color',
    ])
    expect(res.leftovers).toEqual([])
  })
})

describe('normalize_domain (SQL) = normalizeDomainInput (TS)', () => {
  const inputs = [
    'rifas.mx', ' RIFAS.MX ', 'www.rifas.mx', 'rifas.mx.', 'rifas.mx:8080', 'https://www.rifas.mx:443/a/b?c#d',
    'HTTP://Rifas.MX', 'rifas.mx/admin', 'e2e-x.localhost', 'xn--rifas-ola.mx', '', 'localhost', 'ri fas.mx',
    'user@rifas.mx', '-a.mx', 'a-.mx', 'rifás.mx', 'Ka.mx', 'a..mx', 'a'.repeat(64) + '.mx', 'ftp://x.y',
    '\trifas.mx\n', 'www.', 'rifas.mx:', '[::1]', '127.0.0.1',
    'rifas.mx/a\nb', 'rifas.mx?x=1\r\ny', 'https://rifas.mx/\n', 'rifas.mx#\n\n', 'ri\nfas.mx',
  ]
  test('paridad', async () => {
    for (const s of inputs) {
      const [{ r }] = await sql`select normalize_domain(${s}) as r`
      expect(r, JSON.stringify(s)).toBe(normalizeDomainInput(s))
    }
  })
})

describe('suspensión', () => {
  const WRITES: [string, (tx: Tx) => Promise<unknown>][] = [
    ['admin_mark_paid', (tx) => tx`select admin_mark_paid(${a.raffleId}, ${J([])})`],
    ['admin_release', (tx) => tx`select admin_release(${a.raffleId}, ${J([])}, 'x')`],
    ['admin_reassign', (tx) => tx`select admin_reassign(${a.raffleId}, ${J([])}, '8991234567', 'A', 'B', null)`],
    ['admin_comment', (tx) => tx`select admin_comment(${a.raffleId}, ${J([])}, 'x')`],
    ['admin_manual_reserve', (tx) => tx`select admin_manual_reserve(${J({ raffle_id: a.raffleId, tenant_id: a.tenantId })})`],
    ['admin_review_proof', (tx) => tx`select admin_review_proof(${proofId}, true, null, null)`],
    ['admin_roulette_spin', (tx) => tx`select admin_roulette_spin(${a.raffleId})`],
    ['admin_set_winner', (tx) => tx`select admin_set_winner(${a.raffleId}, 6, 0, 'manual', null)`],
    ['admin_clear_winner', (tx) => tx`select admin_clear_winner(${a.raffleId})`],
    ['admin_set_raffle_sellers', (tx) => tx`select admin_set_raffle_sellers(${a.raffleId}, ${[sellerId]}::uuid[])`],
    ['admin_upsert_raffle', (tx) => tx`select admin_upsert_raffle(${a.tenantId}, ${J({})}, null)`],
    ['admin_update_tenant', (tx) => tx`select admin_update_tenant(${a.tenantId}, ${J({})})`],
    ['admin_upsert_seller', (tx) => tx`select admin_upsert_seller(${a.tenantId}, ${J({})})`],
    ['admin_delete_seller', (tx) => tx`select admin_delete_seller(${sellerId})`],
    ['admin_upsert_payment_account', (tx) => tx`select admin_upsert_payment_account(${a.tenantId}, ${J({})})`],
    ['admin_delete_payment_account', (tx) => tx`select admin_delete_payment_account(${accountId})`],
    ['admin_upsert_cover', (tx) => tx`select admin_upsert_cover(${a.tenantId}, ${J({})})`],
    ['admin_delete_cover', (tx) => tx`select admin_delete_cover(${coverId})`],
    ['admin_reorder', (tx) => tx`select admin_reorder('sellers', ${[sellerId]}::uuid[])`],
    ['admin_update_contact', (tx) => tx`select admin_update_contact(${contactId}, 'Ana', null, null)`],
    ['admin_set_contact_blocked', (tx) => tx`select admin_set_contact_blocked(${contactId}, true)`],
    ['admin_remove_member', (tx) => tx`select admin_remove_member(${sellerMemberId})`],
  ]
  const READS: [string, (tx: Tx) => Promise<unknown>][] = [
    ['admin_dashboard', (tx) => tx`select admin_dashboard(${a.raffleId})`],
    ['admin_list_tickets', (tx) => tx`select admin_list_tickets(${a.raffleId}, ${J({})}, 0, 10)`],
    ['admin_list_proofs', (tx) => tx`select admin_list_proofs(${a.tenantId}, 'pending', 0, 10)`],
    ['admin_export_tickets', (tx) => tx`select admin_export_tickets(${a.raffleId}, ${J({})}, null, null, 10)`],
  ]

  async function run(userId: string, calls: [string, (tx: Tx) => Promise<unknown>][]) {
    return asUser(userId, async (tx) => {
      const out: Record<string, string | null> = {}
      for (const [name, call] of calls) out[name] = (await errIn(tx, call))?.message ?? null
      return out
    })
  }

  test('activo: ninguna escritura responde tenant_suspended y una escritura válida sí se aplica', async () => {
    const out = await run(adminA.id, WRITES)
    expect(Object.entries(out).filter(([, m]) => m === 'tenant_suspended')).toEqual([])
    // Prueba positiva (en transacción con rollback): marcar pagado el boleto 5 y cambiar el nombre del cliente.
    const res = await asUser(adminA.id, async (tx) => {
      const [{ r }] = await tx`select admin_mark_paid(${a.raffleId}, ${J([{ number: 5, sign: 0 }])}) as r`
      await tx`select admin_update_tenant(${a.tenantId}, ${J({ name: 'Cliente activo E2E' })})`
      await tx.unsafe('reset role')
      const [k] = await tx`select status from tickets where raffle_id = ${a.raffleId} and number = 5`
      const [t] = await tx`select name from tenants where id = ${a.tenantId}`
      return { r, k, t }
    })
    expect(res.r).toBe(1)
    expect(res.k.status).toBe('paid')
    expect(res.t.name).toBe('Cliente activo E2E')
  })

  test('suspendido: toda escritura admin_* → tenant_suspended; lecturas funcionan; superadmin no se bloquea', async () => {
    await sql`update tenants set status = 'suspended' where id = ${a.tenantId}`
    try {
      const w = await run(adminA.id, WRITES)
      expect(w).toEqual(Object.fromEntries(WRITES.map(([n]) => [n, 'tenant_suspended'])))
      const r = await run(adminA.id, READS)
      expect(r).toEqual(Object.fromEntries(READS.map(([n]) => [n, null])))
      // Vendedor: también bloqueado en lo que sí puede escribir.
      const s = await asUser(sellerA.id, (tx) => errIn(tx, (sp) => sp`select admin_mark_paid(${a.raffleId}, ${J([{ number: 5, sign: 0 }])})`))
      expect(s?.message).toBe('tenant_suspended')
      // Fuera del cliente: sigue siendo forbidden (no filtra el estado).
      const o = await asUser(adminB.id, (tx) => errIn(tx, (sp) => sp`select admin_mark_paid(${a.raffleId}, ${J([])})`))
      expect(o?.message).toBe('forbidden')
      const sw = await run(superU.id, WRITES)
      expect(Object.entries(sw).filter(([, m]) => m === 'tenant_suspended')).toEqual([])
      // Otro cliente activo no se ve afectado.
      const bw = await asUser(adminB.id, (tx) => errIn(tx, (sp) => sp`select admin_update_tenant(${b.tenantId}, ${J({})})`))
      expect(bw).toBeNull()
    } finally {
      await sql`update tenants set status = 'active' where id = ${a.tenantId}`
    }
  })

  test('super_set_tenant_status: suspender → admin_mark_paid tenant_suspended; reactivar → funciona', async () => {
    const res = await asUser(superU.id, async (tx) => {
      await tx`select super_set_tenant_status(${a.tenantId}, 'suspended')`
      const [t1] = await tx`select status from tenants where id = ${a.tenantId}`
      await switchUser(tx, adminA.id)
      const e1 = await errIn(tx, (sp) => sp`select admin_mark_paid(${a.raffleId}, ${J([{ number: 5, sign: 0 }])})`)
      await switchUser(tx, superU.id)
      await tx`select super_set_tenant_status(${a.tenantId}, 'active')`
      await switchUser(tx, adminA.id)
      const [{ r }] = await tx`select admin_mark_paid(${a.raffleId}, ${J([{ number: 5, sign: 0 }])}) as r`
      const [k] = await tx`select status from tickets where raffle_id = ${a.raffleId} and number = 5`
      const log = await tx`select action, data from audit_log where tenant_id = ${a.tenantId} and action = 'super_set_tenant_status' order by created_at, data->>'status' desc`
      await switchUser(tx, superU.id)
      const bad = await errIn(tx, (sp) => sp`select super_set_tenant_status(${a.tenantId}, 'borrado')`)
      const nf = await errIn(tx, (sp) => sp`select super_set_tenant_status(${randomUUID()}, 'active')`)
      return { t1, e1, r, k, log, bad, nf }
    })
    expect(res.t1.status).toBe('suspended')
    expect(res.e1?.message).toBe('tenant_suspended')
    expect(res.r).toBeTruthy()
    expect(res.k.status).toBe('paid')
    expect(res.log.map((l: any) => l.data.status).sort()).toEqual(['active', 'suspended'])
    expect(res.bad && `${res.bad.message}:${res.bad.detail}`).toBe('invalid_input:status')
    expect(res.nf?.message).toBe('not_found')
  })
})

describe('super_list_tenants', () => {
  test('busca por slug/nombre/dominio, filtra estado y cuenta', async () => {
    const [aT] = await sql`select slug from tenants where id = ${a.tenantId}`
    const res = await asUser(superU.id, async (tx) => {
      const [{ r: bySlug }] = await tx`select super_list_tenants(${aT.slug.toUpperCase()}, null, 0, 10) as r`
      const [{ r: byDomain }] = await tx`select super_list_tenants(${aT.slug + '.test'}, 'active', 0, 10) as r`
      const [{ r: suspended }] = await tx`select super_list_tenants(${aT.slug}, 'suspended', 0, 10) as r`
      const [{ r: wild }] = await tx`select super_list_tenants('%', null, 0, 1) as r`
      const [{ r: all }] = await tx`select super_list_tenants(null, null, 0, 2) as r`
      const errs = []
      for (const [st, off, lim] of [['otro', 0, 10], [null, -1, 10], [null, 0, 0], [null, 0, 101]] as const) {
        errs.push(await errIn(tx, (sp) => sp`select super_list_tenants(null, ${st}, ${off}, ${lim})`))
      }
      return { bySlug, byDomain, suspended, wild, all, errs }
    })
    expect(res.bySlug.total).toBe(1)
    expect(res.bySlug.items[0]).toMatchObject({
      id: a.tenantId, slug: aT.slug, status: 'active', raffles: 1, tickets_paid: 1, tickets_reserved: 1,
      domains: [{ domain: `${aT.slug}.test`, is_primary: true }],
    })
    expect(res.bySlug.items[0].domains[0].verified_at).toBeTruthy()
    expect(res.bySlug.items[0].created_at).toBeTruthy()
    expect(res.byDomain.items.map((i: any) => i.id)).toEqual([a.tenantId])
    expect(res.suspended.total).toBe(0)
    expect(res.wild.total).toBe(0)
    expect(res.all.items.length).toBe(2)
    expect(res.all.total).toBeGreaterThanOrEqual(2)
    expect(res.errs.map((e) => e?.message)).toEqual(['invalid_input', 'invalid_input', 'invalid_input', 'invalid_input'])
  })
})

describe('dominios', () => {
  test('agregar, principal, verificar, quitar; nunca el único ni el principal', async () => {
    const [d0] = await sql`select id from tenant_domains where tenant_id = ${b.tenantId}`
    const extra = `zz-${randomUUID().slice(0, 8)}.test`
    const res = await asUser(superU.id, async (tx) => {
      const onlyErr = await errIn(tx, (sp) => sp`select super_remove_domain(${d0.id})`)
      const [{ id }] = await tx`select super_add_domain(${b.tenantId}, ${'https://WWW.' + extra.toUpperCase() + '/'}) as id`
      const dupErr = await errIn(tx, (sp) => sp`select super_add_domain(${a.tenantId}, ${extra})`)
      const badErr = await errIn(tx, (sp) => sp`select super_add_domain(${b.tenantId}, 'nada')`)
      const nfErr = await errIn(tx, (sp) => sp`select super_add_domain(${randomUUID()}, ${'n' + extra})`)
      const [added] = await tx`select domain, is_primary, verified_at from tenant_domains where id = ${id}`
      await tx`select super_mark_domain_verified(${id}, true)`
      const [v1] = await tx`select verified_at from tenant_domains where id = ${id}`
      await tx`select super_set_primary_domain(${id})`
      const prim = await tx`select id, is_primary from tenant_domains where tenant_id = ${b.tenantId} order by is_primary desc`
      const primErr = await errIn(tx, (sp) => sp`select super_remove_domain(${id})`)
      await tx`select super_mark_domain_verified(${id}, false)`
      const [v2] = await tx`select verified_at from tenant_domains where id = ${id}`
      await tx`select super_remove_domain(${d0.id})`
      const left = await tx`select id from tenant_domains where tenant_id = ${b.tenantId}`
      const lastErr = await errIn(tx, (sp) => sp`select super_remove_domain(${id})`)
      const nf2 = await errIn(tx, (sp) => sp`select super_remove_domain(${d0.id})`)
      const log = await tx`select action from audit_log where tenant_id = ${b.tenantId} and action like 'super_%' order by created_at`
      return { onlyErr, id, dupErr, badErr, nfErr, added, v1, prim, primErr, v2, left, lastErr, nf2, log }
    })
    const fmt = (e: any) => e && `${e.message}:${e.detail}`
    expect(fmt(res.onlyErr)).toBe('invalid_input:domain')
    expect(res.added).toEqual({ domain: extra, is_primary: false, verified_at: null })
    expect(fmt(res.dupErr)).toBe('invalid_input:domain')
    expect(fmt(res.badErr)).toBe('invalid_input:domain')
    expect(res.nfErr?.message).toBe('not_found')
    expect(res.v1.verified_at).toBeTruthy()
    expect(res.prim).toEqual([{ id: res.id, is_primary: true }, { id: d0.id, is_primary: false }])
    expect(fmt(res.primErr)).toBe('invalid_input:primary')
    expect(res.v2.verified_at).toBeNull()
    expect(res.left).toEqual([{ id: res.id }])
    expect(fmt(res.lastErr)).toBe('invalid_input:domain')
    expect(res.nf2?.message).toBe('not_found')
    expect(res.log.map((l: any) => l.action).sort()).toEqual([
      'super_add_domain', 'super_mark_domain_verified', 'super_mark_domain_verified', 'super_remove_domain',
      'super_set_primary_domain',
    ])
  })
})

describe('super_add_member', () => {
  test('agrega admin con auditoría; duplicado, rol, superadmin y cliente inexistente → error', async () => {
    const res = await asUser(superU.id, async (tx) => {
      const [{ id }] = await tx`select super_add_member(${b.tenantId}, ${outsider.id}, 'admin') as id`
      const [m] = await tx`select user_id, tenant_id, role, seller_id from members where id = ${id}`
      const dup = await errIn(tx, (sp) => sp`select super_add_member(${b.tenantId}, ${outsider.id}, 'admin')`)
      const role = await errIn(tx, (sp) => sp`select super_add_member(${b.tenantId}, ${adminA.id}, 'seller')`)
      const sup = await errIn(tx, (sp) => sp`select super_add_member(${b.tenantId}, ${superU.id}, 'admin')`)
      const nouser = await errIn(tx, (sp) => sp`select super_add_member(${b.tenantId}, ${randomUUID()}, 'admin')`)
      const nf = await errIn(tx, (sp) => sp`select super_add_member(${randomUUID()}, ${adminA.id}, 'admin')`)
      const log = await tx`select action, data from audit_log where tenant_id = ${b.tenantId} and action = 'super_add_member'`
      return { m, dup, role, sup, nouser, nf, log }
    })
    const fmt = (e: any) => e && `${e.message}:${e.detail}`
    expect(res.m).toEqual({ user_id: outsider.id, tenant_id: b.tenantId, role: 'admin', seller_id: null })
    expect(fmt(res.dup)).toBe('invalid_input:member')
    expect(fmt(res.role)).toBe('invalid_input:role')
    expect(fmt(res.sup)).toBe('invalid_input:user_id')
    expect(fmt(res.nouser)).toBe('invalid_input:user_id')
    expect(res.nf?.message).toBe('not_found')
    expect(res.log).toEqual([{ action: 'super_add_member', data: { role: 'admin' } }])
  })

  test('toma el mismo candado que admin_remove_member (admins del cliente FOR UPDATE)', async () => {
    let release!: () => void
    const held = new Promise<void>((r) => (release = r))
    let locked!: () => void
    const isLocked = new Promise<void>((r) => (locked = r))
    const holder = sql.begin(async (tx) => {
      await tx`select 1 from members where tenant_id = ${b.tenantId} and role = 'admin' order by id for update`
      locked()
      await held
    })
    await isLocked
    try {
      const e = await errOf(asUser(superU.id, async (tx) => {
        await tx`set local lock_timeout = '300ms'`
        await tx`select super_add_member(${b.tenantId}, ${outsider.id}, 'admin')`
      }))
      expect(e?.message).toMatch(/lock timeout/)
    } finally {
      release()
      await holder
    }
  })
})

describe('super_metrics', () => {
  test('cuenta solo lo esperado (deltas en una sola instantánea)', async () => {
    class Rollback extends Error {}
    let res: any
    try {
      await sql.begin('isolation level repeatable read', async (tx) => {
        const metrics = async () => {
          await tx.unsafe('set local role authenticated')
          await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: superU.id, role: 'authenticated' })}, true)`
          const [{ m }] = await tx`select super_metrics() as m`
          await tx.unsafe('reset role')
          return m
        }
        const before = await metrics()
        const slug = `zz-${randomUUID().slice(0, 8)}`
        const [t] = await tx`insert into tenants(slug, name, status) values (${slug}, 'M', 'suspended') returning id`
        await tx`insert into tenants(slug, name) values (${slug + '-b'}, 'M2')`
        const [r] = await tx`insert into raffles(tenant_id, code, name, title, total_tickets, digits, is_active)
          values (${t.id}, 'M001', 'M001', 'M', 100, 3, true) returning id`
        await tx`insert into raffles(tenant_id, code, name, title, total_tickets, digits, is_active)
          values (${t.id}, 'M002', 'M002', 'M', 100, 3, false)`
        await tx`insert into raffle_price_packages(tenant_id, raffle_id, qty, total) values (${t.id}, ${r.id}, 1, 50), (${t.id}, ${r.id}, 3, 120)`
        const [c] = await tx`insert into contacts(tenant_id, phone) values (${t.id}, '7700000009') returning id`
        const res1 = await tx`insert into reservations(tenant_id, raffle_id, contact_id, idempotency_key)
          values (${t.id}, ${r.id}, ${c.id}, ${randomUUID()}), (${t.id}, ${r.id}, ${c.id}, ${randomUUID()}) returning id`
        // Reservación 1: 3 pagados (paquete 120) + 1 en revisión; reservación 2: 1 pagado (50) + 1 apartado.
        await tx`insert into tickets(raffle_id, sign, number, tenant_id, reservation_id, contact_id, status) values
          (${r.id}, 0, 1, ${t.id}, ${res1[0].id}, ${c.id}, 'paid'), (${r.id}, 0, 2, ${t.id}, ${res1[0].id}, ${c.id}, 'paid'),
          (${r.id}, 0, 3, ${t.id}, ${res1[0].id}, ${c.id}, 'paid'), (${r.id}, 0, 4, ${t.id}, ${res1[0].id}, ${c.id}, 'in_review'),
          (${r.id}, 0, 5, ${t.id}, ${res1[1].id}, ${c.id}, 'paid'), (${r.id}, 0, 6, ${t.id}, ${res1[1].id}, ${c.id}, 'reserved')`
        await tx`insert into payment_proofs(tenant_id, raffle_id, contact_id, storage_path, status) values
          (${t.id}, ${r.id}, ${c.id}, 'm/1.jpg', 'pending'), (${t.id}, ${r.id}, ${c.id}, 'm/2.jpg', 'rejected')`
        const after = await metrics()
        res = { before, after }
        throw new Rollback()
      })
    } catch (e) {
      if (!(e instanceof Rollback)) throw e
    }
    const d = (k: string) => Number(res.after[k]) - Number(res.before[k])
    expect(Object.keys(res.after).sort()).toEqual([
      'money_confirmed', 'proofs_pending', 'raffles_active', 'tenants_active', 'tenants_suspended', 'tickets_paid', 'tickets_reserved',
    ])
    expect({
      tenants_active: d('tenants_active'), tenants_suspended: d('tenants_suspended'), raffles_active: d('raffles_active'),
      tickets_paid: d('tickets_paid'), tickets_reserved: d('tickets_reserved'), proofs_pending: d('proofs_pending'),
      money_confirmed: d('money_confirmed'),
    }).toEqual({
      tenants_active: 1, tenants_suspended: 1, raffles_active: 1, tickets_paid: 4, tickets_reserved: 2, proofs_pending: 1,
      money_confirmed: 170,
    })
  })
})

// 0025
describe('super_get_tenant', () => {
  test('datos, dominios, métricas propias y miembros (sin superadmins) del cliente', async () => {
    const c = await createTenant()
    const u1 = await createUser()
    const u2 = await createUser()
    try {
      await sql`update auth.users set email_confirmed_at = now() where id = ${u1.id}`
      const [s] = await sql`select id, name from sellers where tenant_id = ${c.tenantId} order by sort_order limit 1`
      await sql`insert into members(user_id, tenant_id, role) values (${u1.id}, ${c.tenantId}, 'admin')`
      await sql`insert into members(user_id, tenant_id, role, seller_id) values (${u2.id}, ${c.tenantId}, 'seller', ${s.id})`
      await sql`insert into tenant_domains(tenant_id, domain, is_primary) values (${c.tenantId}, ${'b-' + c.tenantId.slice(0, 8) + '.test'}, false)`
      const [ct] = await sql`insert into contacts(tenant_id, phone) values (${c.tenantId}, '7700000077') returning id`
      const [r] = await sql`insert into reservations(tenant_id, raffle_id, contact_id, idempotency_key)
        values (${c.tenantId}, ${c.raffleId}, ${ct.id}, ${randomUUID()}) returning id`
      await sql`insert into tickets(raffle_id, sign, number, tenant_id, reservation_id, contact_id, status) values
        (${c.raffleId}, 0, 1, ${c.tenantId}, ${r.id}, ${ct.id}, 'paid'), (${c.raffleId}, 0, 2, ${c.tenantId}, ${r.id}, ${ct.id}, 'reserved')`
      await sql`insert into payment_proofs(tenant_id, raffle_id, contact_id, storage_path) values (${c.tenantId}, ${c.raffleId}, ${ct.id}, 'g/1.jpg')`

      const out: any = await asUser(superU.id, async (tx) => (await tx`select super_get_tenant(${c.tenantId}) as r`)[0].r)
      expect(out.id).toBe(c.tenantId)
      expect(out.status).toBe('active')
      expect(out.domains.map((d: any) => [d.is_primary, d.verified_at !== null])).toEqual([[true, true], [false, false]])
      expect(out.domains.every((d: any) => typeof d.id === 'string')).toBe(true)
      expect(out.metrics).toEqual({
        raffles: 1, raffles_active: 1, tickets_paid: 1, tickets_reserved: 1, proofs_pending: 1, money_confirmed: 59,
      })
      expect(out.members.map((m: any) => [m.user_id, m.role, m.status, m.seller_name])).toEqual([
        [u1.id, 'admin', 'active', null],
        [u2.id, 'seller', 'invited', s.name],
      ])
      expect(out.members[0].email).toBe(`test+${u1.id}@example.test`)
      // Otro cliente / no existe.
      const err = await errOf(asUser(superU.id, (tx) => tx`select super_get_tenant(${randomUUID()})`))
      expect(err?.message).toBe('not_found')
    } finally {
      await c.cleanup()
      await u1.cleanup()
      await u2.cleanup()
    }
  })
})
