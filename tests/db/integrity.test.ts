import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { asUser, createTenant, createUser, sql, type Tx } from './helpers'
import { purgeOrphanImages } from '@/lib/jobs/purge-orphan-images'

/* eslint-disable @typescript-eslint/no-explicit-any */
// Plan 5 · Task 2 (migración 0027): huérfanos al rechazar/reasignar, FKs compuestas de covers/members,
// payment_proofs.reservation_id (visibilidad exacta del vendedor), URLs de imágenes solo del bucket propio
// y comprobación de imágenes huérfanas (lista en SQL + borrado por la API de Storage).
type Tenant = Awaited<ReturnType<typeof createTenant>>
type User = Awaited<ReturnType<typeof createUser>>

let a: Tenant, b: Tenant
let adminA: User, sellerU1: User, sellerU2: User
let s1: string, s2: string, sB: string

beforeAll(async () => {
  a = await createTenant()
  b = await createTenant()
  adminA = await createUser()
  sellerU1 = await createUser()
  sellerU2 = await createUser()
  const ss = await sql`select id from sellers where tenant_id = ${a.tenantId} order by sort_order`
  s1 = ss[0].id
  s2 = ss[1].id
  sB = (await sql`select id from sellers where tenant_id = ${b.tenantId} order by sort_order limit 1`)[0].id
  await sql`insert into members(user_id, tenant_id, role) values (${adminA.id}, ${a.tenantId}, 'admin')`
  await sql`insert into members(user_id, tenant_id, role, seller_id) values
    (${sellerU1.id}, ${a.tenantId}, 'seller', ${s1}), (${sellerU2.id}, ${a.tenantId}, 'seller', ${s2})`
})

afterAll(async () => {
  await a.cleanup()
  await b.cleanup()
  for (const u of [adminA, sellerU1, sellerU2]) await u.cleanup()
  await sql.end()
})

const rndPhone = () => '75' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0')
const items = (...ns: number[]) => ns.map((n) => ({ number: n, sign: 0 }))
const J = (v: unknown) => sql.json(v as any)
let nextNumber = 300
const nums = (k: number) => Array.from({ length: k }, () => nextNumber++)

async function contact(t: Tenant, phone = rndPhone()) {
  const [c] = await sql`insert into contacts(tenant_id, phone, name, last_name) values (${t.tenantId}, ${phone}, 'Ana', 'López')
    on conflict (tenant_id, phone) do update set name = excluded.name returning id`
  return { contactId: c.id as string, phone }
}

async function reserve(t: Tenant, contactId: string, numbers: number[], o: { status?: string; seller?: string | null } = {}) {
  const [r] = await sql`insert into reservations(tenant_id, raffle_id, contact_id, seller_id, folio, source, idempotency_key)
    values (${t.tenantId}, ${t.raffleId}, ${contactId}, ${o.seller ?? null}, 'INTX000001', 't', ${randomUUID()})
    returning id`
  for (const n of numbers) {
    await sql`insert into tickets(raffle_id, sign, number, tenant_id, reservation_id, contact_id, seller_id, status)
      values (${t.raffleId}, 0, ${n}, ${t.tenantId}, ${r.id}, ${contactId}, ${o.seller ?? null}, ${o.status ?? 'reserved'})`
  }
  return r.id as string
}

async function proof(t: Tenant, contactId: string, reservationId: string | null = null) {
  const [p] = await sql`insert into payment_proofs(tenant_id, raffle_id, contact_id, storage_path, status, reservation_id)
    values (${t.tenantId}, ${t.raffleId}, ${contactId}, ${`${t.tenantId}/${t.raffleId}/${randomUUID()}.jpg`}, 'pending', ${reservationId})
    returning id`
  return p.id as string
}

const status = async (id: string, tx: Tx | typeof sql = sql) =>
  (await tx`select status from payment_proofs where id = ${id}`)[0].status as string
const asOwner = (tx: Tx) => tx.unsafe('reset role')

async function callErr(userId: string, fn: (tx: Tx) => Promise<unknown>) {
  try {
    await asUser(userId, fn)
    return null
  } catch (e: any) {
    return { message: e.message as string, detail: (e.detail ?? null) as string | null }
  }
}

describe('comprobantes huérfanos al rechazar y reasignar', () => {
  test('rechazar un comprobante cierra los otros pendientes del contacto (ya sin boletos en revisión)', async () => {
    const { contactId } = await contact(a)
    await reserve(a, contactId, nums(2), { status: 'in_review' })
    const p1 = await proof(a, contactId)
    const p2 = await proof(a, contactId)
    const r = await asUser(adminA.id, async (tx) => {
      await tx`select admin_review_proof(${p1}, false, 'No se ve el monto')`
      await asOwner(tx)
      return { p1: await status(p1, tx), p2: (await tx`select status, reviewed_by from payment_proofs where id = ${p2}`)[0] }
    })
    expect(r).toEqual({ p1: 'rejected', p2: { status: 'closed', reviewed_by: adminA.id } })
  })

  test('reasignar los boletos en revisión a otro teléfono cierra el pendiente del contacto anterior', async () => {
    const { contactId } = await contact(a)
    const [n1] = nums(1)
    await reserve(a, contactId, [n1], { status: 'in_review' })
    const p = await proof(a, contactId)
    const st = await asUser(adminA.id, async (tx) => {
      await tx`select admin_reassign(${a.raffleId}, ${J(items(n1))}, ${rndPhone()}, 'Beto', 'Ruiz', null)`
      await asOwner(tx)
      return status(p, tx)
    })
    expect(st).toBe('closed')
  })

  test('reasignar parcialmente (el contacto conserva boletos en revisión) no cierra', async () => {
    const { contactId } = await contact(a)
    const [n1, n2] = nums(2)
    await reserve(a, contactId, [n1, n2], { status: 'in_review' })
    const p = await proof(a, contactId)
    const st = await asUser(adminA.id, async (tx) => {
      await tx`select admin_reassign(${a.raffleId}, ${J(items(n1))}, ${rndPhone()}, 'Beto', null, null)`
      await asOwner(tx)
      return status(p, tx)
    })
    expect(st).toBe('pending')
  })
})

describe('FKs compuestas covers.raffle_id y members.seller_id', () => {
  test('portada con rifa de otro cliente → violación de FK; borrar la rifa deja raffle_id nulo', async () => {
    const err = await sql`insert into covers(tenant_id, image_url, raffle_id) values (${a.tenantId}, 'x.jpg', ${b.raffleId})`
      .catch((e) => e)
    expect(err.code).toBe('23503')
    const [r] = await sql`insert into raffles(tenant_id, code, name, title, total_tickets, digits)
      values (${a.tenantId}, ${'C' + randomUUID().slice(0, 6)}, 'x', 'x', 10, 2) returning id`
    const [cv] = await sql`insert into covers(tenant_id, image_url, raffle_id) values (${a.tenantId}, 'x.jpg', ${r.id}) returning id`
    await sql`delete from raffles where id = ${r.id}`
    const [row] = await sql`select tenant_id, raffle_id from covers where id = ${cv.id}`
    expect(row).toEqual({ tenant_id: a.tenantId, raffle_id: null })
  })

  test('miembro con vendedor de otro cliente → violación de FK', async () => {
    const u = await createUser()
    try {
      const err = await sql`insert into members(user_id, tenant_id, role, seller_id) values (${u.id}, ${a.tenantId}, 'seller', ${sB})`
        .catch((e) => e)
      expect(err.code).toBe('23503')
    } finally {
      await u.cleanup()
    }
  })

  test('las FKs de una columna se reemplazaron por las compuestas', async () => {
    const rows = await sql`select conname, pg_get_constraintdef(oid) as def from pg_constraint
      where conrelid in ('covers'::regclass, 'members'::regclass, 'payment_proofs'::regclass) and contype = 'f'
      order by conname`
    const names = rows.map((r) => r.conname)
    expect(names).not.toContain('covers_raffle_id_fkey')
    expect(names).not.toContain('members_seller_id_fkey')
    const def = Object.fromEntries(rows.map((r) => [r.conname, r.def]))
    expect(def.covers_raffle_tenant_fk).toBe('FOREIGN KEY (raffle_id, tenant_id) REFERENCES raffles(id, tenant_id) ON DELETE SET NULL (raffle_id)')
    expect(def.members_seller_tenant_fk).toBe('FOREIGN KEY (seller_id, tenant_id) REFERENCES sellers(id, tenant_id) ON DELETE SET NULL (seller_id)')
    expect(def.payment_proofs_reservation_tenant_fk).toBe(
      'FOREIGN KEY (reservation_id, tenant_id) REFERENCES reservations(id, tenant_id) ON DELETE SET NULL (reservation_id)')
  })
})

describe('payment_proofs.reservation_id', () => {
  const attach = async (phone: string) =>
    (await sql`select attach_proof(${a.tenantId}, ${a.raffleId}, ${phone}, ${`${a.tenantId}/${a.raffleId}/${randomUUID()}.jpg`}) as id`)[0].id as string

  test('attach_proof guarda la reservación cuando el contacto tiene una sola abierta', async () => {
    const { contactId, phone } = await contact(a)
    const res = await reserve(a, contactId, nums(2))
    await reserve(a, contactId, nums(1), { status: 'paid' })
    const id = await attach(phone)
    const [p] = await sql`select reservation_id from payment_proofs where id = ${id}`
    expect(p.reservation_id).toBe(res)
  })

  test('con dos reservaciones abiertas queda nulo', async () => {
    const { contactId, phone } = await contact(a)
    await reserve(a, contactId, nums(1))
    await reserve(a, contactId, nums(1), { status: 'in_review' })
    const id = await attach(phone)
    const [p] = await sql`select reservation_id from payment_proofs where id = ${id}`
    expect(p.reservation_id).toBeNull()
  })

  test('vendedor: con reservation_id ve solo el de su reservación; sin él, la heurística por contacto', async () => {
    const { contactId } = await contact(a)
    const [n1] = nums(1)
    const [n2] = nums(1)
    await reserve(a, contactId, [n1], { seller: s1, status: 'in_review' })
    const res2 = await reserve(a, contactId, [n2], { seller: s2, status: 'in_review' })
    const exact = await proof(a, contactId, res2)
    const heur = await proof(a, contactId, null)

    const seen = async (u: User) => asUser(u.id, async (tx) => {
      const rls = (await tx`select id from payment_proofs where id in (${exact}, ${heur})`).map((r) => r.id)
      const [l] = await tx`select admin_list_proofs(${a.tenantId}, 'pending', 0, 200) as j`
      const listed = (l.j.items as any[]).map((i) => i.id).filter((id) => id === exact || id === heur)
      const [d] = await tx`select admin_dashboard(${a.raffleId}) as j`
      return { rls: rls.sort(), listed: listed.sort(), pending: d.j.pending_proofs as number }
    })
    const v1 = await seen(sellerU1)
    expect(v1.rls).toEqual([heur])
    expect(v1.listed).toEqual([heur])
    const v2 = await seen(sellerU2)
    expect(v2.rls).toEqual([exact, heur].sort())
    expect(v2.listed).toEqual([exact, heur].sort())
    expect(v2.pending - v1.pending).toBe(1)

    // Revisión: el vendedor 1 no puede revisar el comprobante ligado a la reservación del vendedor 2.
    expect(await callErr(sellerU1.id, (tx) => tx`select admin_review_proof(${exact}, false, 'x')`))
      .toMatchObject({ message: 'forbidden' })
  })
})

describe('URLs de imágenes: solo public-assets/<tenant>/ del propio cliente', () => {
  const own = (t: Tenant, kind = 'prize') =>
    `https://proj.supabase.co/storage/v1/object/public/public-assets/${t.tenantId}/${kind}/${randomUUID()}.jpg`
  const raffle = (patch: Record<string, unknown>) => (tx: Tx) =>
    tx`select admin_upsert_raffle(${a.tenantId}, ${J({ id: a.raffleId, ...patch })}, null)`

  test.each([
    ['prize_images externa', () => ({ prize_images: ['https://x.test/a.png'] }), 'prize_images'],
    ['prize_images de otro cliente', () => ({ prize_images: [own(b)] }), 'prize_images'],
    ['prize_images con ..', () => ({ prize_images: [own(a).replace('/prize/', '/../')] }), 'prize_images'],
    ['ticket_prize_image externa', () => ({ ticket_prize_image: 'https://x.test/t.png' }), 'ticket_prize_image'],
    ['ticket_prize_image de otro cliente', () => ({ ticket_prize_image: own(b, 'ticket') }), 'ticket_prize_image'],
  ] as const)('admin_upsert_raffle rechaza %s', async (_n, patch, field) => {
    expect(await callErr(adminA.id, raffle(patch()))).toEqual({ message: 'invalid_input', detail: field })
  })

  test('admin_upsert_raffle acepta URLs del bucket propio', async () => {
    const urls = [own(a), own(a)]
    const t = own(a, 'ticket')
    const r = await asUser(adminA.id, async (tx) => {
      await raffle({ prize_images: urls, ticket_prize_image: t })(tx)
      return (await tx`select prize_images, ticket_prize_image from raffles where id = ${a.raffleId}`)[0]
    })
    expect(r).toEqual({ prize_images: urls, ticket_prize_image: t })
  })

  test('admin_update_tenant: logo externo o de otro cliente → invalid_input logo_url; propio y null se aceptan', async () => {
    for (const bad of ['https://x.test/l.png', own(b, 'logo')]) {
      expect(await callErr(adminA.id, (tx) => tx`select admin_update_tenant(${a.tenantId}, ${J({ logo_url: bad })})`))
        .toEqual({ message: 'invalid_input', detail: 'logo_url' })
    }
    for (const ok of [own(a, 'logo'), null]) {
      expect(await callErr(adminA.id, (tx) => tx`select admin_update_tenant(${a.tenantId}, ${J({ logo_url: ok })})`)).toBeNull()
    }
  })

  test('admin_upsert_cover: imagen externa o de otro cliente → invalid_input image_url', async () => {
    for (const bad of ['https://x.test/c.png', own(b, 'cover')]) {
      expect(await callErr(adminA.id, (tx) => tx`select admin_upsert_cover(${a.tenantId}, ${J({ image_url: bad })})`))
        .toEqual({ message: 'invalid_input', detail: 'image_url' })
    }
    expect(await callErr(adminA.id, (tx) => tx`select admin_upsert_cover(${a.tenantId}, ${J({ image_url: own(a, 'cover') })})`)).toBeNull()
  })

  test('admin_set_winner: imagen externa o de otro cliente → invalid_input; propia se guarda', async () => {
    for (const bad of ['https://x.test/g.png', own(b, 'winner')]) {
      expect(await callErr(adminA.id, (tx) => tx`select admin_set_winner(${a.raffleId}, 1, 0, 'manual', ${bad})`))
        .toMatchObject({ message: 'invalid_input' })
    }
    const img = own(a, 'winner')
    const r = await asUser(adminA.id, async (tx) => {
      await tx`select admin_set_winner(${a.raffleId}, 1, 0, 'manual', ${img})`
      return (await tx`select winner_image from raffles where id = ${a.raffleId}`)[0]
    })
    expect(r.winner_image).toBe(img)
  })

  test('solo en escritura: filas existentes con URLs antiguas no se tocan (sin CHECK validado)', async () => {
    const [cv] = await sql`insert into covers(tenant_id, image_url) values (${a.tenantId}, 'https://legacy.test/c.jpg') returning image_url`
    expect(cv.image_url).toBe('https://legacy.test/c.jpg')
    const [n] = await sql`select count(*)::int as n from pg_constraint
      where conrelid in ('covers'::regclass, 'raffles'::regclass, 'tenants'::regclass) and contype = 'c' and convalidated
        and pg_get_constraintdef(oid) ~ 'public-assets'`
    expect(n.n).toBe(0)
  })
})

describe('imágenes huérfanas (orphan_public_images + purgeOrphanImages)', () => {
  const storage = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const bucket = storage.storage.from('public-assets')
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const uploaded: string[] = []

  async function put(t: Tenant, kind: string, ageHours: number) {
    const path = `${t.tenantId}/${kind}/${randomUUID()}.png`
    const { error } = await bucket.upload(path, png, { contentType: 'image/png', upsert: false })
    if (error) throw error
    uploaded.push(path)
    if (ageHours > 0) {
      await sql`update storage.objects set created_at = now() - make_interval(hours => ${ageHours})
        where bucket_id = 'public-assets' and name = ${path}`
    }
    return { path, url: bucket.getPublicUrl(path).data.publicUrl }
  }

  afterAll(async () => {
    if (uploaded.length) await bucket.remove(uploaded)
  })

  test('lista solo objetos > 24 h sin referencia del cliente indicado; dry run no borra; apply sí', async () => {
    const logo = await put(a, 'logo', 48)
    const cover = await put(a, 'cover', 48)
    const prize = await put(a, 'prize', 48)
    const ticket = await put(a, 'ticket', 48)
    const winner = await put(a, 'winner', 48)
    const inHtml = await put(a, 'prize', 48)
    const orphan = await put(a, 'prize', 48)
    const fresh = await put(a, 'prize', 1)
    const otherTenant = await put(b, 'prize', 48)

    await sql`update tenants set logo_url = ${logo.url} where id = ${a.tenantId}`
    await sql`insert into covers(tenant_id, image_url) values (${a.tenantId}, ${cover.url})`
    await sql`update raffles set prize_images = ${[prize.url]}, ticket_prize_image = ${ticket.url},
      winner_image = ${winner.url}, prize_html = ${`<p><img src="${inHtml.url}"></p>`} where id = ${a.raffleId}`

    const rows = await sql`select name from orphan_public_images(${a.tenantId}, 1000)`
    expect(rows.map((r) => r.name)).toEqual([orphan.path])
    const all = (await sql`select name from orphan_public_images(null, 100000)`).map((r) => r.name)
    expect(all).toContain(otherTenant.path)
    expect(all).not.toContain(fresh.path)

    const dry = await purgeOrphanImages(storage, { tenantId: a.tenantId })
    expect(dry).toEqual({ dryRun: true, candidates: [orphan.path], removed: [] })
    const still = await sql`select count(*)::int as n from storage.objects where bucket_id = 'public-assets' and name = ${orphan.path}`
    expect(still[0].n).toBe(1)

    const done = await purgeOrphanImages(storage, { tenantId: a.tenantId, dryRun: false })
    expect(done).toEqual({ dryRun: false, candidates: [orphan.path], removed: [orphan.path] })
    const left = (await sql`select name from storage.objects where bucket_id = 'public-assets' and name = any(${uploaded})`)
      .map((r) => r.name).sort()
    expect(left).toEqual(uploaded.filter((p) => p !== orphan.path).sort())
  })

  test('solo service_role puede ejecutar orphan_public_images', async () => {
    const [r] = await sql`select
      has_function_privilege('anon', 'orphan_public_images(uuid, int)', 'execute') as anon,
      has_function_privilege('authenticated', 'orphan_public_images(uuid, int)', 'execute') as auth,
      has_function_privilege('service_role', 'orphan_public_images(uuid, int)', 'execute') as svc`
    expect(r).toEqual({ anon: false, auth: false, svc: true })
  })
})
