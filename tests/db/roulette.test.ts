import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { randomUUID } from 'node:crypto'
import { asUser, createTenant, createUser, sql } from './helpers'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Tenant = Awaited<ReturnType<typeof createTenant>>
type User = Awaited<ReturnType<typeof createUser>>

let a: Tenant, b: Tenant, empty: Tenant
let adminA: User, adminB: User, sellerU: User
const users: User[] = []
/** URL pública del bucket propio (única forma que aceptan las RPC desde 0027). */
const asset = (t: Tenant, kind: string) =>
  `https://proj.supabase.co/storage/v1/object/public/public-assets/${t.tenantId}/${kind}/00000000-0000-4000-8000-000000000001.png`

async function mkPaid(t: Tenant, number: number, status = 'paid', name = 'Mariana', last = 'Hernández') {
  const phone = '77' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0')
  const [c] = await sql`insert into contacts(tenant_id, phone, name, last_name) values (${t.tenantId}, ${phone}, ${name}, ${last}) returning id`
  // Folio con la forma real (4 letras + 6 dígitos), distinto por apartado.
  const folio = 'MARI' + String(Math.floor(Math.random() * 1e6)).padStart(6, '0')
  const [r] = await sql`insert into reservations(tenant_id, raffle_id, contact_id, folio, idempotency_key)
    values (${t.tenantId}, ${t.raffleId}, ${c.id}, ${folio}, ${randomUUID()}) returning id`
  await sql`insert into tickets(raffle_id, sign, number, tenant_id, reservation_id, contact_id, status, paid_at)
    values (${t.raffleId}, 0, ${number}, ${t.tenantId}, ${r.id}, ${c.id}, ${status}, ${status === 'paid' ? new Date() : null})`
  return c.id as string
}

beforeAll(async () => {
  a = await createTenant()
  b = await createTenant()
  empty = await createTenant()
  adminA = await createUser()
  adminB = await createUser()
  sellerU = await createUser()
  users.push(adminA, adminB, sellerU)
  await sql`insert into members(user_id, tenant_id, role) values (${adminA.id}, ${a.tenantId}, 'admin'), (${adminB.id}, ${b.tenantId}, 'admin'), (${adminA.id}, ${empty.tenantId}, 'admin')`
  await sql`insert into members(user_id, tenant_id, role, seller_id)
    select ${sellerU.id}, ${a.tenantId}, 'seller', id from sellers where tenant_id = ${a.tenantId} limit 1`
  // Boletos de la rifa de `a` que usan las pruebas (cada prueba corre sola con esto): 11, 22, 33 pagados; 44 apartado.
  await mkPaid(a, 11)
  await mkPaid(a, 22)
  await mkPaid(a, 33)
  await mkPaid(a, 44, 'reserved')
})

/** Gira como `userId` y confirma (fuera de la transacción de rollback de asUser). */
async function spinCommitted(userId: string, raffleId: string): Promise<any> {
  const claims = JSON.stringify({ sub: userId, role: 'authenticated' })
  return sql.begin(async (tx) => {
    await tx.unsafe('set local role authenticated')
    await tx`select set_config('request.jwt.claims', ${claims}, true)`
    const [{ r }] = await tx`select admin_roulette_spin(${raffleId}) as r`
    return r
  })
}

afterAll(async () => {
  for (const t of [a, b, empty]) await t.cleanup()
  for (const u of users) await u.cleanup()
  await sql.end()
})

describe('admin_roulette_spin', () => {
  test('sin boletos pagados → no_paid_tickets', async () => {
    await expect(asUser(adminA.id, (tx) => tx`select admin_roulette_spin(${empty.raffleId})`)).rejects.toThrow(/no_paid_tickets/)
  })

  test('seller y admin de otro cliente → forbidden', async () => {
    await expect(asUser(sellerU.id, (tx) => tx`select admin_roulette_spin(${a.raffleId})`)).rejects.toThrow(/forbidden/)
    await expect(asUser(adminB.id, (tx) => tx`select admin_roulette_spin(${a.raffleId})`)).rejects.toThrow(/forbidden/)
  })

  test('300 giros con 3 pagados: salen los 3 (≥ 50 c/u), una fila por giro, solo pagados', async () => {
    const counts = new Map<number, number>()
    const res = await asUser(adminA.id, async (tx) => {
      // Conteos relativos (otras pruebas pueden haber dejado giros confirmados en la misma rifa).
      const [{ n0 }] = await tx`select count(*)::int as n0 from roulette_draws where raffle_id = ${a.raffleId}`
      const [{ au0 }] = await tx`select count(*)::int as au0 from audit_log where tenant_id = ${a.tenantId} and action = 'roulette_spin'`
      const out: any[] = []
      for (let i = 0; i < 300; i++) {
        const [{ r }] = await tx`select admin_roulette_spin(${a.raffleId}) as r`
        out.push(r)
      }
      await tx.unsafe('reset role')
      const [{ n }] = await tx`select count(*)::int as n from roulette_draws where raffle_id = ${a.raffleId}`
      const [{ au }] = await tx`select count(*)::int as au from audit_log where tenant_id = ${a.tenantId} and action = 'roulette_spin'`
      return { out, n: n - n0, au: au - au0 }
    })
    for (const r of res.out) counts.set(r.number, (counts.get(r.number) ?? 0) + 1)
    expect([...counts.keys()].sort()).toEqual([11, 22, 33])
    for (const c of counts.values()) expect(c).toBeGreaterThanOrEqual(50)
    expect(res.out[0]).toMatchObject({ sign: 0, holder_masked: 'Mar*** Her***', total_paid: 3 })
    expect(res.out[0].draw_id).toBeTruthy()
    expect(res.n).toBe(300)
    expect(res.au).toBe(300)
  })

  test('dos giros concurrentes (dos conexiones) → dos filas', async () => {
    const claims = JSON.stringify({ sub: adminA.id, role: 'authenticated' })
    const spin = () =>
      sql.begin(async (tx) => {
        await tx.unsafe('set local role authenticated')
        await tx`select set_config('request.jwt.claims', ${claims}, true)`
        const [{ r }] = await tx`select admin_roulette_spin(${a.raffleId}) as r`
        await new Promise((res) => setTimeout(res, 150))
        return r as any
      })
    const before = (await sql`select count(*)::int as n from roulette_draws where raffle_id = ${a.raffleId}`)[0].n
    const [r1, r2] = await Promise.all([spin(), spin()])
    expect(r1.draw_id).not.toBe(r2.draw_id)
    const after = (await sql`select count(*)::int as n from roulette_draws where raffle_id = ${a.raffleId}`)[0].n
    expect(after - before).toBe(2)
  })
})

describe('admin_set_winner / admin_clear_winner', () => {
  test('boleto pagado → nombre enmascarado y número con ceros', async () => {
    const r = await asUser(adminA.id, async (tx) => {
      const [{ r }] = await tx`select admin_set_winner(${a.raffleId}, 22, 0, 'roulette', ${asset(a, 'winner')}) as r`
      await tx.unsafe('reset role')
      const [row] = await tx`select winner_ticket, winner_name, winner_image from raffles where id = ${a.raffleId}`
      const [au] = await tx`select data from audit_log where tenant_id = ${a.tenantId} and action = 'set_winner'`
      return { r, row, au }
    })
    expect(r.r.sold).toBe(true)
    expect(r.row).toMatchObject({ winner_ticket: '00022', winner_name: 'Mar*** Her***', winner_image: asset(a, 'winner') })
    expect(r.au.data).toMatchObject({ number: 22, source: 'roulette', sold: true })
  })

  test('número libre o no pagado → "Número no vendido"; imagen http o fuente inválida → invalid_input', async () => {
    const r = await asUser(adminA.id, async (tx) => {
      const [{ r: free }] = await tx`select admin_set_winner(${a.raffleId}, 500, 0, 'manual') as r`
      const [{ r: unpaid }] = await tx`select admin_set_winner(${a.raffleId}, 44, 0, 'lottery') as r`
      await tx.unsafe('reset role')
      const [row] = await tx`select winner_ticket, winner_name, winner_image from raffles where id = ${a.raffleId}`
      return { free, unpaid, row }
    })
    expect(r.free.sold).toBe(false)
    expect(r.unpaid.sold).toBe(false)
    expect(r.row).toMatchObject({ winner_ticket: '00044', winner_name: 'Número no vendido', winner_image: null })
    await expect(asUser(adminA.id, (tx) => tx`select admin_set_winner(${a.raffleId}, 22, 0, 'manual', 'http://x.test/a.png')`)).rejects.toThrow(/invalid_input/)
    await expect(asUser(adminA.id, (tx) => tx`select admin_set_winner(${a.raffleId}, 22, 0, 'otro')`)).rejects.toThrow(/invalid_input/)
  })

  test('número fuera de rango, negativo o signo inválido → invalid_input (sin truncar)', async () => {
    // Rifa a: start_from 1, 1000 boletos, 5 dígitos, sin signo.
    for (const [n, sg] of [[1001, 0], [0, 0], [-1, 0], [22, 1], [22, 13], [22, -1]] as const) {
      await expect(asUser(adminA.id, (tx) => tx`select admin_set_winner(${a.raffleId}, ${n}, ${sg}, 'manual')`)).rejects.toThrow(/invalid_input/)
    }
    const s = await createTenant({ digits: 3, totalTickets: 1000, startFrom: 0 })
    try {
      const adm = await createUser()
      users.push(adm)
      await sql`insert into members(user_id, tenant_id, role) values (${adm.id}, ${s.tenantId}, 'admin')`
      await expect(asUser(adm.id, (tx) => tx`select admin_set_winner(${s.raffleId}, 1000, 0, 'manual')`)).rejects.toThrow(/invalid_input/)
      const [{ r }] = await asUser(adm.id, (tx) => tx`select admin_set_winner(${s.raffleId}, 7, 0, 'manual') as r`)
      expect((r as any).winner_ticket).toBe('007')
      // Rifa por signo: el signo 0 no es válido; 1-12 sí.
      await sql`update raffles set is_sign = true where id = ${s.raffleId}`
      await expect(asUser(adm.id, (tx) => tx`select admin_set_winner(${s.raffleId}, 7, 0, 'manual')`)).rejects.toThrow(/invalid_input/)
      const [{ r: ok }] = await asUser(adm.id, (tx) => tx`select admin_set_winner(${s.raffleId}, 7, 5, 'manual') as r`)
      expect((ok as any).sold).toBe(false)
    } finally {
      await s.cleanup()
    }
  })

  test('borrar el contacto conserva el historial de la ruleta', async () => {
    const t = await createTenant()
    try {
      const cid = await mkPaid(t, 5)
      await sql`insert into members(user_id, tenant_id, role) values (${adminA.id}, ${t.tenantId}, 'admin')`
      await spinCommitted(adminA.id, t.raffleId)
      await sql`delete from tickets where raffle_id = ${t.raffleId}`
      await sql`delete from reservations where raffle_id = ${t.raffleId}`
      await sql`delete from contacts where id = ${cid}`
      const rows = await sql`select contact_id, holder_masked from roulette_draws where raffle_id = ${t.raffleId}`
      expect(rows).toHaveLength(1)
      expect(rows[0].contact_id).toBeNull()
      expect(rows[0].holder_masked).toBe('Mar*** Her***')
    } finally {
      await t.cleanup()
    }
  })

  test('seller y admin ajeno → forbidden; clear_winner limpia', async () => {
    await expect(asUser(sellerU.id, (tx) => tx`select admin_set_winner(${a.raffleId}, 22, 0, 'manual')`)).rejects.toThrow(/forbidden/)
    await expect(asUser(adminB.id, (tx) => tx`select admin_clear_winner(${a.raffleId})`)).rejects.toThrow(/forbidden/)
    const row = await asUser(adminA.id, async (tx) => {
      await tx`select admin_set_winner(${a.raffleId}, 22, 0, 'manual')`
      await tx`select admin_clear_winner(${a.raffleId})`
      await tx.unsafe('reset role')
      return (await tx`select winner_ticket, winner_name, winner_image from raffles where id = ${a.raffleId}`)[0]
    })
    expect(row).toMatchObject({ winner_ticket: null, winner_name: null, winner_image: null })
  })
})

describe('superadmin de plataforma y otro cliente', () => {
  test('el superadmin gira, registra y quita el ganador en cualquier cliente; un admin no toca otro cliente', async () => {
    const su = await createUser()
    users.push(su)
    await sql`insert into members(user_id, tenant_id, role) values (${su.id}, null, 'superadmin')`
    const r = await asUser(su.id, async (tx) => {
      const [{ s }] = await tx`select admin_roulette_spin(${a.raffleId}) as s`
      const [{ w }] = await tx`select admin_set_winner(${a.raffleId}, 22, 0, 'roulette') as w`
      await tx`select admin_clear_winner(${a.raffleId})`
      await tx.unsafe('reset role')
      const [row] = await tx`select winner_ticket from raffles where id = ${a.raffleId}`
      const [d] = await tx`select created_by from roulette_draws where id = ${s.draw_id}`
      return { s, w, row, d }
    })
    expect([11, 22, 33]).toContain(r.s.number)
    expect(r.d.created_by).toBe(su.id)
    expect(r.w).toMatchObject({ sold: true, winner_ticket: '00022', winner_name: 'Mar*** Her***' })
    expect(r.row.winner_ticket).toBeNull()
    // Admin de a sobre la rifa de b (y viceversa): forbidden en girar, registrar y quitar.
    for (const [user, raffleId] of [[adminA.id, b.raffleId], [adminB.id, a.raffleId]] as const) {
      await expect(asUser(user, (tx) => tx`select admin_roulette_spin(${raffleId})`)).rejects.toThrow(/forbidden/)
      await expect(asUser(user, (tx) => tx`select admin_set_winner(${raffleId}, 1, 0, 'manual')`)).rejects.toThrow(/forbidden/)
      await expect(asUser(user, (tx) => tx`select admin_clear_winner(${raffleId})`)).rejects.toThrow(/forbidden/)
    }
  })
})

describe('public_roulette_draws', () => {
  test('solo service_role; no expone teléfono ni nombre completo; respeta límite', async () => {
    const [p] = await sql`select has_function_privilege('anon', 'public_roulette_draws(uuid, int)', 'execute') as anon,
      has_function_privilege('authenticated', 'public_roulette_draws(uuid, int)', 'execute') as auth,
      has_function_privilege('service_role', 'public_roulette_draws(uuid, int)', 'execute') as svc`
    expect(p).toMatchObject({ anon: false, auth: false, svc: true })
    // Rifa propia con exactamente 2 giros confirmados (no depende de lo que dejaron otras pruebas).
    const t = await createTenant()
    try {
      await sql`insert into members(user_id, tenant_id, role) values (${adminA.id}, ${t.tenantId}, 'admin')`
      await mkPaid(t, 9)
      await spinCommitted(adminA.id, t.raffleId)
      await spinCommitted(adminA.id, t.raffleId)
      const [{ r }] = await sql`select public_roulette_draws(${t.raffleId}, 1) as r`
      expect(r).toHaveLength(1)
      const [{ all }] = await sql`select jsonb_array_length(public_roulette_draws(${t.raffleId}, 20)) as all`
      expect(all).toBe(2)
      expect(Object.keys(r[0]).sort()).toEqual(['created_at', 'holder_masked', 'number', 'sign'])
      expect(r[0]).toMatchObject({ number: 9, sign: 0, holder_masked: 'Mar*** Her***' })
      const text = JSON.stringify(r)
      expect(text).not.toMatch(/Mariana|Hernández|77\d{8}/)
    } finally {
      await t.cleanup()
    }
  })
})
