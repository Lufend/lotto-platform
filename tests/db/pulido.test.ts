import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { randomUUID } from 'node:crypto'
import { asUser, createTenant, createUser, sql, type Tx } from './helpers'

/* eslint-disable @typescript-eslint/no-explicit-any */
// Plan 5 · Task 7b (migración 0031): imágenes ya guardadas pasan sin validar (solo se validan las que cambian),
// búsqueda sin acentos (contacts.search_name), super_add_domain marca principal si no hay ninguno y
// admin_roulette_spin con error propio si los pagados cambian a mitad del giro.
type Tenant = Awaited<ReturnType<typeof createTenant>>
type User = Awaited<ReturnType<typeof createUser>>

let a: Tenant
let adminA: User, superU: User

beforeAll(async () => {
  a = await createTenant()
  adminA = await createUser()
  superU = await createUser()
  await sql`insert into members(user_id, tenant_id, role) values (${adminA.id}, ${a.tenantId}, 'admin')`
  await sql`insert into members(user_id, tenant_id, role) values (${superU.id}, null, 'superadmin')`
})

afterAll(async () => {
  await a.cleanup()
  for (const u of [adminA, superU]) await u.cleanup()
  await sql.end()
})

const J = (v: unknown) => sql.json(v as any)
const own = (kind = 'prize') => `https://proj.supabase.co/storage/v1/object/public/public-assets/${a.tenantId}/${kind}/${randomUUID()}.jpg`

async function callErr(userId: string, fn: (tx: Tx) => Promise<unknown>) {
  try {
    await asUser(userId, fn)
    return null
  } catch (e: any) {
    return { message: e.message as string, detail: (e.detail ?? null) as string | null }
  }
}

describe('imágenes: solo se validan las que cambian', () => {
  const LEGACY = 'https://legacy.test/premio.jpg'
  const LEGACY_T = 'https://legacy.test/boleto.jpg'
  const LEGACY_LOGO = 'https://legacy.test/logo.png'

  beforeAll(async () => {
    await sql`update raffles set prize_images = ${[LEGACY]}, ticket_prize_image = ${LEGACY_T} where id = ${a.raffleId}`
    await sql`update tenants set logo_url = ${LEGACY_LOGO} where id = ${a.tenantId}`
  })

  const raffle = (patch: Record<string, unknown>) => (tx: Tx) =>
    tx`select admin_upsert_raffle(${a.tenantId}, ${J({ id: a.raffleId, ...patch })}, null)`

  test('rifa: reenviar las URLs antiguas guardadas pasa (sin cambios)', async () => {
    expect(await callErr(adminA.id, raffle({ name: 'Renombrada', prize_images: [LEGACY], ticket_prize_image: LEGACY_T }))).toBeNull()
  })

  test('rifa: agregar una propia junto a la antigua pasa; una externa nueva no', async () => {
    const mine = own()
    const r = await asUser(adminA.id, async (tx) => {
      await raffle({ prize_images: [LEGACY, mine] })(tx)
      return (await tx`select prize_images from raffles where id = ${a.raffleId}`)[0]
    })
    expect(r.prize_images).toEqual([LEGACY, mine])
    expect(await callErr(adminA.id, raffle({ prize_images: [LEGACY, 'https://x.test/nueva.png'] })))
      .toEqual({ message: 'invalid_input', detail: 'prize_images' })
    expect(await callErr(adminA.id, raffle({ ticket_prize_image: 'https://x.test/otra.png' })))
      .toEqual({ message: 'invalid_input', detail: 'ticket_prize_image' })
  })

  test('rifa nueva: sin valores guardados, una URL externa se rechaza', async () => {
    const err = await callErr(adminA.id, (tx) => tx`select admin_upsert_raffle(${a.tenantId},
      ${J({ code: 'TNEW', name: 'N', title: 'N', total_tickets: 10, digits: 2, prize_images: [LEGACY] })}, null)`)
    expect(err).toEqual({ message: 'invalid_input', detail: 'prize_images' })
  })

  test('marca: el logo antiguo guardado pasa; uno externo distinto no', async () => {
    expect(await callErr(adminA.id, (tx) => tx`select admin_update_tenant(${a.tenantId}, ${J({ name: 'X', logo_url: LEGACY_LOGO })})`))
      .toBeNull()
    expect(await callErr(adminA.id, (tx) => tx`select admin_update_tenant(${a.tenantId}, ${J({ logo_url: 'https://x.test/l2.png' })})`))
      .toEqual({ message: 'invalid_input', detail: 'logo_url' })
  })
})

describe('búsqueda sin acentos', () => {
  test('search_name = nombre + apellido sin acentos; anon/authenticated no ejecutan unaccent_immutable', async () => {
    const phone = '76' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0')
    const [c] = await sql`insert into contacts(tenant_id, phone, name, last_name)
      values (${a.tenantId}, ${phone}, 'JOSÉ', 'PÉREZ NÚÑEZ') returning search_name`
    expect(c.search_name).toBe('JOSE PEREZ NUNEZ')
    const rows = await asUser(adminA.id, (tx) =>
      tx`select phone from contacts where tenant_id = ${a.tenantId} and search_name ilike '%perez%' and search_name ilike '%nunez%'`)
    expect(rows.map((r) => r.phone)).toEqual([phone])
    const [p] = await sql`select has_function_privilege('anon', 'public.unaccent_immutable(text)', 'execute') as anon,
      has_function_privilege('authenticated', 'public.unaccent_immutable(text)', 'execute') as auth`
    expect(p).toEqual({ anon: false, auth: false })
  })
})

describe('super_add_domain', () => {
  test('cliente con dominios pero ninguno principal → el nuevo queda como principal', async () => {
    const t = await createTenant()
    try {
      await sql`update tenant_domains set is_primary = false where tenant_id = ${t.tenantId}`
      const extra = `p${randomUUID().slice(0, 8)}.test`
      const rows = await asUser(superU.id, async (tx) => {
        await tx`select super_add_domain(${t.tenantId}, ${extra})`
        await tx.unsafe('reset role')
        return tx`select domain from tenant_domains where tenant_id = ${t.tenantId} and is_primary`
      })
      expect(rows.map((r) => r.domain)).toEqual([extra])
      // Con un principal existente, el nuevo no lo es.
      await sql`update tenant_domains set is_primary = true where tenant_id = ${t.tenantId}`
      const other = `q${randomUUID().slice(0, 8)}.test`
      const prim = await asUser(superU.id, async (tx) => {
        await tx`select super_add_domain(${t.tenantId}, ${other})`
        await tx.unsafe('reset role')
        return (await tx`select is_primary from tenant_domains where domain = ${other}`)[0].is_primary
      })
      expect(prim).toBe(false)
    } finally {
      await t.cleanup()
    }
  })
})

describe('admin_roulette_spin', () => {
  test("el desplazamiento cae fuera (pagados cambiaron tras contar) → 'spin_retry', no 'no_paid_tickets'", async () => {
    const def = (await sql`select pg_get_functiondef('public.admin_roulette_spin(uuid)'::regprocedure) as d`)[0].d as string
    const after = def.slice(def.indexOf('offset v_idx limit 1'))
    expect(after).toMatch(/if not found then\s+raise exception using errcode = 'P0001', message = 'spin_retry'/)
    // Sin pagados sigue siendo no_paid_tickets.
    expect(await callErr(adminA.id, (tx) => tx`select admin_roulette_spin(${a.raffleId})`)).toMatchObject({ message: 'no_paid_tickets' })
  })
})
