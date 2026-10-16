import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { randomUUID } from 'node:crypto'
import { asUser, createTenant, createUser, sql, type Tx } from './helpers'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Tenant = Awaited<ReturnType<typeof createTenant>>
type User = Awaited<ReturnType<typeof createUser>>

const tenants: Tenant[] = []
const users: User[] = []
const usedIps: string[] = []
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
const rndPhone = () => '76' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0')

let a: Tenant, b: Tenant
let adminA: User, sellerU: User, superU: User
let s1: string, s2: string
let contactA: string, accountA: string

beforeAll(async () => {
  a = await tenant()
  b = await tenant()
  adminA = await user()
  sellerU = await user()
  superU = await user()
  const ss = await sql`select id from sellers where tenant_id = ${a.tenantId} order by sort_order`
  s1 = ss[0].id
  s2 = ss[1].id
  await sql`insert into members(user_id, tenant_id, role) values (${adminA.id}, ${a.tenantId}, 'admin')`
  await sql`insert into members(user_id, tenant_id, role, seller_id) values (${sellerU.id}, ${a.tenantId}, 'seller', ${s1})`
  await sql`insert into members(user_id, tenant_id, role) values (${superU.id}, null, 'superadmin')`
  const [c] = await sql`insert into contacts(tenant_id, phone, name) values (${a.tenantId}, ${rndPhone()}, 'Ana') returning id`
  contactA = c.id
  const [p] = await sql`insert into payment_accounts(tenant_id, type) values (${a.tenantId}, 'oxxo') returning id`
  accountA = p.id
})

afterAll(async () => {
  for (const t of tenants) {
    await sql`delete from rate_limits where key like ${'reserve:phone:' + t.tenantId + ':%'}`
    await t.cleanup()
  }
  for (const u of users) await u.cleanup()
  if (usedIps.length) await sql`delete from rate_limits where key = any(${usedIps.map((ip) => 'reserve:ip:' + ip)})`
  await sql.end()
})

const J = (v: unknown) => sql.json(v as any)
/** URL pública del bucket propio (única forma que aceptan las RPC desde 0027). */
const asset = (t: Tenant, kind: string) =>
  `https://proj.supabase.co/storage/v1/object/public/public-assets/${t.tenantId}/${kind}/00000000-0000-4000-8000-000000000001.png`
const asOwner = (tx: Tx) => tx.unsafe('reset role')
/** Error de la llamada como { message, detail } (null si no falla). */
const errOf = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: any) => ({ message: e.message as string, detail: (e.detail ?? null) as string | null }),
  )
/** Ejecuta una llamada como `uid` y devuelve su error. */
const callErr = (uid: string, fn: (tx: Tx) => Promise<unknown>) => errOf(asUser(uid, fn))

const baseRaffle = (code: string) => ({
  code, name: code, title: 'Rifa ' + code, total_tickets: 1000, digits: 4, start_from: 0,
})

describe('admin_upsert_raffle', () => {
  test('crear con paquetes → existe con 2 paquetes, audit_log; actualizar reemplaza paquetes', async () => {
    const r = await asUser(adminA.id, async (tx) => {
      const [{ id }] = await tx`select admin_upsert_raffle(${a.tenantId}, ${J({
        ...baseRaffle('N001'), draw_date: '2027-01-01T20:00:00-06:00', opportunity_offsets: [100, 200],
        opportunity_type: 'mixed', prize_images: [asset(a, 'prize')], reservation_minutes: null,
      })}, ${J([{ qty: 1, total: 50 }, { qty: 5, total: 200 }])}) as id`
      await asOwner(tx)
      const [raffle] = await tx`select * from raffles where id = ${id}`
      const pk1 = await tx`select qty, total::float as total from raffle_price_packages where raffle_id = ${id} order by qty`
      await tx.unsafe('set local role authenticated')
      const [{ id: id2 }] = await tx`select admin_upsert_raffle(${a.tenantId}, ${J({ id, title: 'Nuevo título' })},
        ${J([{ qty: 2, total: 90 }, { qty: 10, total: 400 }, { qty: 20, total: 700 }])}) as id`
      await asOwner(tx)
      const [raffle2] = await tx`select * from raffles where id = ${id}`
      const pk2 = await tx`select qty, total::float as total, tenant_id from raffle_price_packages where raffle_id = ${id} order by qty`
      const audit = await tx`select * from audit_log where tenant_id = ${a.tenantId} and entity = 'raffle' and entity_id = ${id}`
      return { id, id2, raffle, raffle2, pk1, pk2, audit }
    })
    expect(r.raffle.tenant_id).toBe(a.tenantId)
    expect(r.raffle.code).toBe('N001')
    expect(r.raffle.opportunity_offsets).toEqual([100, 200])
    expect(r.raffle.prize_images).toEqual([asset(a, 'prize')])
    expect(r.raffle.reservation_minutes).toBeNull()
    expect(r.raffle.is_active).toBe(true) // default de la tabla
    expect(r.pk1).toEqual([{ qty: 1, total: 50 }, { qty: 5, total: 200 }])
    expect(r.id2).toBe(r.id)
    expect(r.raffle2.title).toBe('Nuevo título')
    expect(r.raffle2.code).toBe('N001') // claves ausentes no cambian
    expect(r.pk2.map((p: any) => [p.qty, p.total])).toEqual([[2, 90], [10, 400], [20, 700]])
    expect(r.pk2.every((p: any) => p.tenant_id === a.tenantId)).toBe(true)
    expect(r.audit.length).toBe(2)
    expect(r.audit.every((x: any) => x.user_id === adminA.id)).toBe(true)
  })

  test('p_packages null al actualizar → paquetes sin cambios', async () => {
    const pk = await asUser(adminA.id, async (tx) => {
      await tx`select admin_upsert_raffle(${a.tenantId}, ${J({ id: a.raffleId, name: 'X' })}, null)`
      await asOwner(tx)
      return tx`select qty from raffle_price_packages where raffle_id = ${a.raffleId} order by qty`
    })
    expect(pk.map((p: any) => p.qty)).toEqual([1, 10])
  })

  test('código duplicado (sin distinguir mayúsculas) → invalid_input detail code', async () => {
    expect(await callErr(adminA.id, (tx) => tx`select admin_upsert_raffle(${a.tenantId}, ${J(baseRaffle('t001'))}, null)`))
      .toEqual({ message: 'invalid_input', detail: 'code' })
    // Mismo código en otro tenant: permitido.
    const id = await asUser(superU.id, async (tx) => (await tx`select admin_upsert_raffle(${b.tenantId}, ${J(baseRaffle('N001'))}, null) as id`)[0].id)
    expect(id).toBeTruthy()
  })

  test('rifa de otro tenant → forbidden (con su tenant o con el propio)', async () => {
    expect((await callErr(adminA.id, (tx) => tx`select admin_upsert_raffle(${b.tenantId}, ${J({ id: b.raffleId, name: 'X' })}, null)`))?.message).toBe('forbidden')
    expect((await callErr(adminA.id, (tx) => tx`select admin_upsert_raffle(${a.tenantId}, ${J({ id: b.raffleId, name: 'X' })}, null)`))?.message).toBe('forbidden')
    expect((await callErr(adminA.id, (tx) => tx`select admin_upsert_raffle(${b.tenantId}, ${J(baseRaffle('Z1'))}, null)`))?.message).toBe('forbidden')
  })

  test('id inexistente → not_found', async () => {
    expect((await callErr(adminA.id, (tx) => tx`select admin_upsert_raffle(${a.tenantId}, ${J({ id: randomUUID(), name: 'X' })}, null)`))?.message).toBe('not_found')
  })

  test.each([
    ['clave desconocida', { winner_name: 'X' }, 'winner_name'],
    ['tenant_id no permitido', { tenant_id: randomUUID() }, 'tenant_id'],
    ['free_redirect_whatsapp (columna retirada)', { free_redirect_whatsapp: true }, 'free_redirect_whatsapp'],
    ['código con espacios', { code: 'A B' }, 'code'],
    ['total_tickets texto', { total_tickets: '10' }, 'total_tickets'],
    ['total_tickets 0', { total_tickets: 0 }, 'total_tickets'],
    ['digits insuficientes', { total_tickets: 100000, digits: 4 }, 'digits'],
    ['date_mode inválido', { date_mode: 'X' }, 'date_mode'],
    ['draw_date no fecha', { draw_date: 'mañana' }, 'draw_date'],
    ['is_active no booleano', { is_active: 'true' }, 'is_active'],
    ['opportunity_offsets con texto', { opportunity_offsets: ['1'] }, 'opportunity_offsets'],
    ['prize_images sin https', { prize_images: ['javascript:x'] }, 'prize_images'],
    ['currency inválida', { currency: 'pesos' }, 'currency'],
    ['name vacío', { name: '  ' }, 'name'],
  ])('%s → invalid_input con detail', async (_n, patch, field) => {
    expect(await callErr(adminA.id, (tx) => tx`select admin_upsert_raffle(${a.tenantId}, ${J({ ...baseRaffle('V1'), ...patch })}, null)`))
      .toEqual({ message: 'invalid_input', detail: field })
  })

  test('crear sin campos obligatorios → invalid_input', async () => {
    expect(await callErr(adminA.id, (tx) => tx`select admin_upsert_raffle(${a.tenantId}, ${J({ code: 'V2', name: 'V2' })}, null)`))
      .toEqual({ message: 'invalid_input', detail: 'title' })
  })

  test.each([
    ['no arreglo', { qty: 1, total: 1 }],
    ['qty 0', [{ qty: 0, total: 1 }]],
    ['qty repetido', [{ qty: 1, total: 1 }, { qty: 1, total: 2 }]],
    ['total negativo', [{ qty: 1, total: -1 }]],
    ['clave extra', [{ qty: 1, total: 1, x: 1 }]],
    ['qty decimal', [{ qty: 1.5, total: 1 }]],
  ])('paquetes: %s → invalid_input detail packages', async (_n, pk) => {
    expect(await callErr(adminA.id, (tx) => tx`select admin_upsert_raffle(${a.tenantId}, ${J({ id: a.raffleId })}, ${J(pk)})`))
      .toEqual({ message: 'invalid_input', detail: 'packages' })
  })

  test('cambiar forma con boletos → raffle_has_tickets', async () => {
    const t = await tenant()
    const [c] = await sql`insert into contacts(tenant_id, phone, name) values (${t.tenantId}, ${rndPhone()}, 'Ana') returning id`
    const [rv] = await sql`insert into reservations(tenant_id, raffle_id, contact_id, folio, idempotency_key)
      values (${t.tenantId}, ${t.raffleId}, ${c.id}, 'ANAX000001', ${randomUUID()}) returning id`
    await sql`insert into tickets(raffle_id, sign, number, tenant_id, reservation_id, contact_id, status)
      values (${t.raffleId}, 0, 5, ${t.tenantId}, ${rv.id}, ${c.id}, 'reserved')`
    expect((await callErr(superU.id, (tx) => tx`select admin_upsert_raffle(${t.tenantId}, ${J({ id: t.raffleId, total_tickets: 2000 })}, null)`))?.message)
      .toBe('raffle_has_tickets')
    // Cambios que no son de forma: permitidos.
    expect(await callErr(superU.id, (tx) => tx`select admin_upsert_raffle(${t.tenantId}, ${J({ id: t.raffleId, title: 'Otro', total_tickets: 1000 })}, null)`)).toBeNull()
  })
})

describe('admin_update_tenant', () => {
  test('actualiza columnas permitidas y deja audit_log sin valores', async () => {
    const r = await asUser(adminA.id, async (tx) => {
      await tx`select admin_update_tenant(${a.tenantId}, ${J({
        name: 'Rifas A', brand_color: '#A1b2C3', whatsapp_channel_url: 'https://whatsapp.com/channel/x',
        primary_phone: '8991234567', facebook_id: 'rifas.a', instagram_id: null, logo_url: asset(a, 'logo'),
        phone_country_code: '1', invert_color: true, allowed_states: ['TAMAULIPAS', 'NUEVO LEÓN'],
        faq: [{ q: '¿Cuándo?', a: 'Pronto' }],
        settings: { show_folio: true, phone_format: 'center', reservation_date_timezone: 'America/Mexico_City', unpaid_label: 'PENDIENTE' },
      })})`
      await asOwner(tx)
      const [t] = await tx`select * from tenants where id = ${a.tenantId}`
      const audit = await tx`select * from audit_log where tenant_id = ${a.tenantId} and action = 'update_tenant'`
      return { t, audit }
    })
    expect(r.t.name).toBe('Rifas A')
    expect(r.t.brand_color).toBe('#A1b2C3')
    expect(r.t.primary_phone).toBe('8991234567')
    expect(r.t.allowed_states).toEqual(['TAMAULIPAS', 'NUEVO LEÓN'])
    expect(r.t.faq).toEqual([{ q: '¿Cuándo?', a: 'Pronto' }])
    expect(r.t.settings.reservation_date_timezone).toBe('America/Mexico_City')
    expect(r.t).not.toHaveProperty('templates')
    expect(r.audit.length).toBe(1)
    expect(JSON.stringify(r.audit[0].data)).not.toContain('8991234567')
  })

  test.each([
    ['brand_color red', { brand_color: 'red' }, 'brand_color'],
    ['whatsapp javascript:', { whatsapp_channel_url: 'javascript:x' }, 'whatsapp_channel_url'],
    ['columna no permitida status', { status: 'suspended' }, 'status'],
    ['slug no permitido', { slug: 'x' }, 'slug'],
    ['primary_phone 9 dígitos', { primary_phone: '899123456' }, 'primary_phone'],
    ['faq no arreglo', { faq: { q: 'a', a: 'b' } }, 'faq'],
    ['faq sin a', { faq: [{ q: 'a' }] }, 'faq'],
    ['faq con número', { faq: [{ q: 'a', a: 1 }] }, 'faq'],
    ['faq 31 elementos', { faq: Array.from({ length: 31 }, () => ({ q: 'a', a: 'b' })) }, 'faq'],
    ['facebook_id con /', { facebook_id: 'a/b' }, 'facebook_id'],
    ['logo_url http', { logo_url: 'http://x.test/l.png' }, 'logo_url'],
    ['phone_country_code letras', { phone_country_code: '+52' }, 'phone_country_code'],
    ['allowed_states con número', { allowed_states: [1] }, 'allowed_states'],
    ['templates (columna retirada)', { templates: { reminder: 'x' } }, 'templates'],
    ['settings no objeto', { settings: [] }, 'settings'],
    ['settings clave desconocida', { settings: { foo: true } }, 'settings'],
    ['settings booleano como texto', { settings: { show_folio: 'true' } }, 'settings'],
    ['settings enum inválido', { settings: { phone_format: 'east' } }, 'settings'],
    ['settings after_reserve (retirada)', { settings: { after_reserve: 'whatsapp' } }, 'settings'],
    ['settings include_previous_unpaid (retirada)', { settings: { include_previous_unpaid: true } }, 'settings'],
    ['settings unpaid_label número', { settings: { unpaid_label: 1 } }, 'settings'],
    ['zona America/Guadalajara (no está en pg_timezone_names)', { settings: { reservation_date_timezone: 'America/Guadalajara' } }, 'settings'],
    ['zona inventada', { settings: { reservation_date_timezone: 'Mars/Phobos' } }, 'settings'],
    ['name null', { name: null }, 'name'],
  ])('%s → invalid_input con detail', async (_n, patch, field) => {
    expect(await callErr(adminA.id, (tx) => tx`select admin_update_tenant(${a.tenantId}, ${J(patch)})`))
      .toEqual({ message: 'invalid_input', detail: field })
  })

  test('zona null permitida', async () => {
    expect(await callErr(adminA.id, (tx) => tx`select admin_update_tenant(${a.tenantId}, ${J({ settings: { reservation_date_timezone: null } })})`)).toBeNull()
  })

  test('otro tenant → forbidden; superadmin → permitido', async () => {
    expect((await callErr(adminA.id, (tx) => tx`select admin_update_tenant(${b.tenantId}, ${J({ name: 'X' })})`))?.message).toBe('forbidden')
    expect(await callErr(superU.id, (tx) => tx`select admin_update_tenant(${b.tenantId}, ${J({ name: 'X' })})`)).toBeNull()
  })
})

describe('vendedores', () => {
  test('crear, actualizar, asignar a rifa y borrar', async () => {
    const r = await asUser(adminA.id, async (tx) => {
      const [{ id }] = await tx`select admin_upsert_seller(${a.tenantId}, ${J({ name: 'Vendedor N', phone: '8990000099' })}) as id`
      await tx`select admin_upsert_seller(${a.tenantId}, ${J({ id, in_rotation: false, sort_order: 7 })})`
      await tx`select admin_set_raffle_sellers(${a.raffleId}, ${[s2, id]}::uuid[])`
      await asOwner(tx)
      const [s] = await tx`select * from sellers where id = ${id}`
      const rs = await tx`select seller_id from raffle_sellers where raffle_id = ${a.raffleId}`
      await tx.unsafe('set local role authenticated')
      await tx`select admin_delete_seller(${id})`
      await asOwner(tx)
      const gone = (await tx`select 1 from sellers where id = ${id}`).length === 0
      const audit = await tx`select action from audit_log where tenant_id = ${a.tenantId} and entity = 'seller' and entity_id = ${id} order by created_at`
      return { s, rs, gone, audit, id }
    })
    expect(r.s).toMatchObject({ tenant_id: a.tenantId, name: 'Vendedor N', phone: '8990000099', in_rotation: false, sort_order: 7 })
    expect(r.rs.map((x: any) => x.seller_id).sort()).toEqual([s2, r.id].sort())
    expect(r.gone).toBe(true)
    expect(r.audit.length).toBe(3)
  })

  test('validaciones: teléfono, clave desconocida', async () => {
    expect(await callErr(adminA.id, (tx) => tx`select admin_upsert_seller(${a.tenantId}, ${J({ name: 'X', phone: '123' })})`))
      .toEqual({ message: 'invalid_input', detail: 'phone' })
    expect(await callErr(adminA.id, (tx) => tx`select admin_upsert_seller(${a.tenantId}, ${J({ name: 'X', phone: '8990000099', tenant_id: b.tenantId })})`))
      .toEqual({ message: 'invalid_input', detail: 'tenant_id' })
  })

  test('borrar vendedor con usuario vinculado → invalid_input seller_has_user', async () => {
    expect(await callErr(adminA.id, (tx) => tx`select admin_delete_seller(${s1})`))
      .toEqual({ message: 'invalid_input', detail: 'seller_has_user' })
  })

  test('borrar vendedor conserva boletos/reservas con seller_id null', async () => {
    const [x] = await sql`insert into sellers(tenant_id, name, phone) values (${a.tenantId}, 'Temporal', '8990000098') returning id`
    const [c] = await sql`insert into contacts(tenant_id, phone, name) values (${a.tenantId}, ${rndPhone()}, 'Ana') returning id`
    const [rv] = await sql`insert into reservations(tenant_id, raffle_id, contact_id, seller_id, folio, idempotency_key)
      values (${a.tenantId}, ${a.raffleId}, ${c.id}, ${x.id}, 'ANAX000001', ${randomUUID()}) returning id`
    await sql`insert into tickets(raffle_id, sign, number, tenant_id, reservation_id, contact_id, seller_id, status)
      values (${a.raffleId}, 0, 900, ${a.tenantId}, ${rv.id}, ${c.id}, ${x.id}, 'reserved')`
    const r = await asUser(adminA.id, async (tx) => {
      await tx`select admin_delete_seller(${x.id})`
      await asOwner(tx)
      const [t] = await tx`select seller_id from tickets where raffle_id = ${a.raffleId} and number = 900`
      const [res] = await tx`select seller_id from reservations where id = ${rv.id}`
      return { t, res }
    })
    expect(r).toEqual({ t: { seller_id: null }, res: { seller_id: null } })
  })

  test('vendedor de otro tenant: actualizar/borrar/asignar → forbidden o invalid_input', async () => {
    const [sb] = await sql`select id from sellers where tenant_id = ${b.tenantId} limit 1`
    expect((await callErr(adminA.id, (tx) => tx`select admin_upsert_seller(${a.tenantId}, ${J({ id: sb.id, name: 'X' })})`))?.message).toBe('forbidden')
    expect((await callErr(adminA.id, (tx) => tx`select admin_delete_seller(${sb.id})`))?.message).toBe('forbidden')
    expect(await callErr(adminA.id, (tx) => tx`select admin_set_raffle_sellers(${a.raffleId}, ${[sb.id]}::uuid[])`))
      .toEqual({ message: 'invalid_input', detail: 'seller_ids' })
  })
})

describe('cuentas de pago y portadas', () => {
  test('crear/actualizar/borrar cuenta de pago', async () => {
    const r = await asUser(adminA.id, async (tx) => {
      const [{ id }] = await tx`select admin_upsert_payment_account(${a.tenantId}, ${J({
        type: 'transfer', bank: 'BBVA', holder_name: 'RIFAS A', clabe: '012345678901234567' })}) as id`
      await tx`select admin_upsert_payment_account(${a.tenantId}, ${J({ id, active: false })})`
      await asOwner(tx)
      const [p] = await tx`select * from payment_accounts where id = ${id}`
      await tx.unsafe('set local role authenticated')
      await tx`select admin_delete_payment_account(${id})`
      await asOwner(tx)
      return { p, gone: (await tx`select 1 from payment_accounts where id = ${id}`).length === 0 }
    })
    expect(r.p).toMatchObject({ tenant_id: a.tenantId, type: 'transfer', bank: 'BBVA', active: false })
    expect(r.gone).toBe(true)
  })

  test('cuenta de pago: tipo inválido, clabe inválida → invalid_input', async () => {
    expect(await callErr(adminA.id, (tx) => tx`select admin_upsert_payment_account(${a.tenantId}, ${J({ type: 'paypal' })})`))
      .toEqual({ message: 'invalid_input', detail: 'type' })
    expect(await callErr(adminA.id, (tx) => tx`select admin_upsert_payment_account(${a.tenantId}, ${J({ type: 'transfer', clabe: '123' })})`))
      .toEqual({ message: 'invalid_input', detail: 'clabe' })
  })

  test('crear/borrar portada; rifa de otro tenant → invalid_input raffle_id', async () => {
    const r = await asUser(adminA.id, async (tx) => {
      const [{ id }] = await tx`select admin_upsert_cover(${a.tenantId}, ${J({ image_url: asset(a, 'cover'), raffle_id: a.raffleId })}) as id`
      await asOwner(tx)
      const [c] = await tx`select * from covers where id = ${id}`
      await tx.unsafe('set local role authenticated')
      await tx`select admin_delete_cover(${id})`
      await asOwner(tx)
      return { c, gone: (await tx`select 1 from covers where id = ${id}`).length === 0 }
    })
    expect(r.c).toMatchObject({ tenant_id: a.tenantId, raffle_id: a.raffleId, image_url: asset(a, 'cover') })
    expect(r.gone).toBe(true)
    expect(await callErr(adminA.id, (tx) => tx`select admin_upsert_cover(${a.tenantId}, ${J({ image_url: asset(a, 'cover'), raffle_id: b.raffleId })})`))
      .toEqual({ message: 'invalid_input', detail: 'raffle_id' })
    expect(await callErr(adminA.id, (tx) => tx`select admin_upsert_cover(${a.tenantId}, ${J({ image_url: 'javascript:alert(1)' })})`))
      .toEqual({ message: 'invalid_input', detail: 'image_url' })
  })
})

describe('admin_reorder', () => {
  test('asigna sort_order por posición (1-based)', async () => {
    const r = await asUser(adminA.id, async (tx) => {
      await tx`select admin_reorder('sellers', ${[s2, s1]}::uuid[])`
      await asOwner(tx)
      return tx`select id, sort_order from sellers where id in (${s1}, ${s2})`
    })
    const m = Object.fromEntries(r.map((x: any) => [x.id, x.sort_order]))
    expect(m).toEqual({ [s2]: 1, [s1]: 2 })
  })

  test('ids de dos tenants → rechazado (admin: forbidden; superadmin: invalid_input)', async () => {
    const [sb] = await sql`select id from sellers where tenant_id = ${b.tenantId} limit 1`
    expect((await callErr(adminA.id, (tx) => tx`select admin_reorder('sellers', ${[s1, sb.id]}::uuid[])`))?.message).toBe('forbidden')
    expect(await callErr(superU.id, (tx) => tx`select admin_reorder('sellers', ${[s1, sb.id]}::uuid[])`))
      .toEqual({ message: 'invalid_input', detail: 'ids' })
  })

  test('solo ids de otro tenant → forbidden; tabla no permitida / repetidos / inexistente', async () => {
    const [sb] = await sql`select id from sellers where tenant_id = ${b.tenantId} limit 1`
    expect((await callErr(adminA.id, (tx) => tx`select admin_reorder('sellers', ${[sb.id]}::uuid[])`))?.message).toBe('forbidden')
    expect(await callErr(adminA.id, (tx) => tx`select admin_reorder('raffles', ${[a.raffleId]}::uuid[])`))
      .toEqual({ message: 'invalid_input', detail: 'table' })
    expect(await callErr(adminA.id, (tx) => tx`select admin_reorder('sellers', ${[s1, s1]}::uuid[])`))
      .toEqual({ message: 'invalid_input', detail: 'ids' })
    expect((await callErr(adminA.id, (tx) => tx`select admin_reorder('sellers', ${[s1, randomUUID()]}::uuid[])`))?.message).toBe('not_found')
  })
})

describe('contactos', () => {
  let ipSeq = 0
  const nextIp = () => {
    const ip = `198.51.${Math.floor(Math.random() * 200)}.${++ipSeq}`
    usedIps.push(ip)
    return ip
  }

  test('admin_update_contact: mayúsculas, recorte, audit sin PII', async () => {
    const phone = rndPhone()
    const [c] = await sql`insert into contacts(tenant_id, phone, name) values (${a.tenantId}, ${phone}, 'ana') returning id`
    const r = await asUser(adminA.id, async (tx) => {
      await tx`select admin_update_contact(${c.id}, ${'  maría '}, ${' lópez'}, ${'tamaulipas'})`
      await asOwner(tx)
      const [x] = await tx`select name, last_name, state from contacts where id = ${c.id}`
      const [au] = await tx`select * from audit_log where tenant_id = ${a.tenantId} and action = 'update_contact'`
      return { x, au }
    })
    expect(r.x).toEqual({ name: 'MARÍA', last_name: 'LÓPEZ', state: 'TAMAULIPAS' })
    expect(r.au.entity_id).toBe(c.id)
    expect(JSON.stringify(r.au.data ?? {})).not.toMatch(/MAR|ana|L[OÓ]PEZ|TAMAULIPAS|7\d{9}/i)
    expect(await callErr(adminA.id, (tx) => tx`select admin_update_contact(${c.id}, ${''}, null, null)`))
      .toEqual({ message: 'invalid_input', detail: 'name' })
    expect(await callErr(adminA.id, (tx) => tx`select admin_update_contact(${c.id}, ${'A'}, ${'x'.repeat(101)}, null)`))
      .toEqual({ message: 'invalid_input', detail: 'last_name' })
  })

  test('bloquear contacto → reserve_tickets posterior → blocked', async () => {
    const phone = rndPhone()
    const [c] = await sql`insert into contacts(tenant_id, phone, name) values (${a.tenantId}, ${phone}, 'Ana') returning id`
    await asUser(adminA.id, async (tx) => {
      await tx`select admin_set_contact_blocked(${c.id}, true)`
      await asOwner(tx)
      const [x] = await tx`select blocked from contacts where id = ${c.id}`
      expect(x.blocked).toBe(true)
      const payload = { tenant_id: a.tenantId, raffle_id: a.raffleId, idempotency_key: randomUUID(), phone, name: 'Ana', numbers: [700] }
      const e = await errOf(tx.savepoint((sp) => sp`select reserve_tickets(${J(payload)}, ${nextIp()})`))
      expect(e?.message).toBe('blocked')
    })
  })

  test('contacto de otro tenant → forbidden; inexistente → not_found', async () => {
    const [c] = await sql`insert into contacts(tenant_id, phone, name) values (${b.tenantId}, ${rndPhone()}, 'Ana') returning id`
    expect((await callErr(adminA.id, (tx) => tx`select admin_set_contact_blocked(${c.id}, true)`))?.message).toBe('forbidden')
    expect((await callErr(adminA.id, (tx) => tx`select admin_update_contact(${c.id}, ${'X'}, null, null)`))?.message).toBe('forbidden')
    expect((await callErr(adminA.id, (tx) => tx`select admin_set_contact_blocked(${randomUUID()}, true)`))?.message).toBe('not_found')
  })
})

describe('vendedor no puede llamar ninguna', () => {
  test.each([
    ['admin_upsert_raffle', (tx: Tx) => tx`select admin_upsert_raffle(${a.tenantId}, ${J({ id: a.raffleId, name: 'X' })}, null)`],
    ['admin_update_tenant', (tx: Tx) => tx`select admin_update_tenant(${a.tenantId}, ${J({ name: 'X' })})`],
    ['admin_upsert_seller', (tx: Tx) => tx`select admin_upsert_seller(${a.tenantId}, ${J({ name: 'X', phone: '8990000097' })})`],
    ['admin_delete_seller', (tx: Tx) => tx`select admin_delete_seller(${s2})`],
    ['admin_set_raffle_sellers', (tx: Tx) => tx`select admin_set_raffle_sellers(${a.raffleId}, ${[s1]}::uuid[])`],
    ['admin_upsert_payment_account', (tx: Tx) => tx`select admin_upsert_payment_account(${a.tenantId}, ${J({ type: 'oxxo' })})`],
    ['admin_delete_payment_account', (tx: Tx) => tx`select admin_delete_payment_account(${accountA})`],
    ['admin_upsert_cover', (tx: Tx) => tx`select admin_upsert_cover(${a.tenantId}, ${J({ image_url: asset(a, 'cover') })})`],
    ['admin_reorder', (tx: Tx) => tx`select admin_reorder('sellers', ${[s1, s2]}::uuid[])`],
    ['admin_update_contact', (tx: Tx) => tx`select admin_update_contact(${contactA}, ${'X'}, null, null)`],
    ['admin_set_contact_blocked', (tx: Tx) => tx`select admin_set_contact_blocked(${contactA}, true)`],
  ])('%s → forbidden', async (_n, fn) => {
    expect((await callErr(sellerU.id, fn as any))?.message).toBe('forbidden')
  })

  test('admin_delete_cover → forbidden', async () => {
    const [cv] = await sql`insert into covers(tenant_id, image_url) values (${a.tenantId}, 'https://x.test/c.png') returning id`
    expect((await callErr(sellerU.id, (tx) => tx`select admin_delete_cover(${cv.id})`))?.message).toBe('forbidden')
  })
})
