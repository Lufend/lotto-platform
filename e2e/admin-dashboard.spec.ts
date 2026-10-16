import { randomUUID } from 'node:crypto'
import { test, expect, type Page } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import { credentials, storageStatePath } from './admin-helpers'
import { demoTenantId, freeNumbers, sql } from './db'
import { withTestIp } from './test-ip'

// Teléfono de prueba exclusivo de esta spec: la limpieza borra solo lo de este teléfono en el cliente demo.
const PHONE = '8990005555'
test.describe.configure({ mode: 'serial' })
test.use(withTestIp('admin-dashboard'))

let tenantId = ''
let raffle: { id: string; start_from: number; total_tickets: number }
let state = 'JALISCO'

async function cleanup() {
  await sql`
    delete from tickets where tenant_id = ${tenantId}
      and contact_id in (select id from contacts where tenant_id = ${tenantId} and phone = ${PHONE})`
  await sql`
    delete from reservations where tenant_id = ${tenantId}
      and contact_id in (select id from contacts where tenant_id = ${tenantId} and phone = ${PHONE})`
  await sql`delete from contacts where tenant_id = ${tenantId} and phone = ${PHONE}`
  await sql`delete from rate_limits where key = ${`reserve:phone:${tenantId}:${PHONE}`}`
}

test.beforeAll(async () => {
  tenantId = await demoTenantId()
  const [t] = await sql`select allowed_states from tenants where id = ${tenantId}`
  if (t.allowed_states?.length) state = t.allowed_states[0]
  const [r] = await sql`select id, start_from, total_tickets from raffles where tenant_id = ${tenantId} and code = 'D001'`
  raffle = r as typeof raffle
  await cleanup()
})
test.afterAll(async () => {
  await cleanup()
})

/** Valor de una tarjeta de indicador (`data-testid="stat-<id>"`, ver DashboardView). */
async function statValue(page: Page, id: string): Promise<string> {
  return (await page.getByTestId(`stat-${id}`).getByTestId('stat-value').innerText()).trim()
}
const toNumber = (s: string) => Number(s.replace(/[^\d.]/g, ''))

test('apartados públicos (2 boletos) y uno del vendedor aparecen en el tablero', async ({ request }) => {
  const nums = await freeNumbers(raffle, 3)
  const res = await request.post('/api/reserve', {
    data: {
      raffleId: raffle.id,
      phone: PHONE,
      name: 'Prueba',
      lastName: 'Tablero',
      state,
      numbers: nums.slice(0, 2),
      sign: null,
      source: 't',
      idempotencyKey: randomUUID(),
    },
  })
  expect(res.ok()).toBeTruthy()

  // Un boleto del vendedor (RPC del panel con la sesión del vendedor; se queda con su seller_id).
  const { email, password } = credentials('seller')
  const sb = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { error: signErr } = await sb.auth.signInWithPassword({ email, password })
  expect(signErr).toBeNull()
  const { error } = await sb.rpc('admin_manual_reserve', {
    p_payload: {
      raffle_id: raffle.id,
      phone: PHONE,
      name: 'Prueba',
      last_name: 'Tablero',
      state,
      numbers: [nums[2]],
      sign: null,
      source: null,
      idempotency_key: randomUUID(),
    },
  })
  expect(error).toBeNull()
})

test.describe('admin', () => {
  test.use({ storageState: storageStatePath('admin') })

  test('ve indicadores, tablas y enlace a comprobantes', async ({ page }) => {
    await page.goto('/admin?rifa=D001')
    await expect(page.getByRole('heading', { name: 'Inicio', level: 1 })).toBeVisible()
    expect(toNumber(await statValue(page, 'reserved'))).toBeGreaterThanOrEqual(2)
    expect(toNumber(await statValue(page, 'pending'))).toBeGreaterThanOrEqual(118)
    for (const l of ['Vendidos', 'En revisión', 'Libres', '$ Confirmado']) {
      await expect(page.getByRole('region', { name: 'Resumen' }).getByText(l, { exact: true })).toBeVisible()
    }
    await expect(page.getByRole('link', { name: /Comprobantes pendientes/ })).toHaveAttribute('href', '/admin/comprobantes')
    await expect(page.getByRole('progressbar', { name: 'Avance de ventas' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Por vendedor' })).toBeVisible()
    const origen = page.getByRole('region', { name: 'Por origen' })
    await expect(origen.getByText('TikTok')).toBeVisible()
    await expect(origen.getByText('Directo')).toBeVisible()
    await expect(page.getByText(/^(Faltan |Sorteo vencido|Sin fecha)/)).toBeVisible()
  })

  test('selector cambia de rifa y la rifa por defecto carga', async ({ page }) => {
    await page.goto('/admin')
    await expect(page.getByRole('heading', { name: 'Inicio', level: 1 })).toBeVisible()
    const nav = page.getByRole('navigation', { name: 'Rifa' })
    await nav.getByRole('link', { name: /D100K/ }).click()
    await expect(page).toHaveURL(/rifa=D100K/)
    await expect(page.getByRole('heading', { level: 2, name: /D100K/ })).toBeVisible()
    await expect(nav.getByRole('link', { name: /D100K/ })).toHaveAttribute('aria-current', 'page')
  })

  test('nunca lista rifas de otro cliente aunque el usuario sea admin de ambos', async ({ page }) => {
    // Segundo cliente con una rifa y el mismo usuario admin como miembro (por RLS la vería sin el filtro).
    const slug = `e2eotro${randomUUID().replace(/-/g, '').slice(0, 10)}`
    const code = `OT${randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase()}`
    const [t] = await sql`insert into tenants(slug, name) values (${slug}, 'Otro cliente E2E') returning id`
    try {
      await sql`insert into raffles(tenant_id, code, name, title, total_tickets, digits, start_from, date_mode,
          is_active, is_ready_for_sale, opportunity_type, reservation_minutes)
        values (${t.id}, ${code}, ${code}, 'Rifa de otro cliente', 100, 3, 1, 'SOLD_OUT', true, true, 'direct', 60)`
      const [u] = await sql`select id from auth.users where email = ${credentials('admin').email}`
      await sql`insert into members(user_id, tenant_id, role) values (${u.id}, ${t.id}, 'admin')`

      await page.goto('/admin')
      const nav = page.getByRole('navigation', { name: 'Rifa' })
      await expect(nav.getByRole('link', { name: /D001/ })).toBeVisible()
      await expect(nav.getByRole('link', { name: new RegExp(code) })).toHaveCount(0)
      await expect(page.getByText(code)).toHaveCount(0)
      // Ni pidiéndola por código: cae en una rifa del cliente actual.
      await page.goto(`/admin?rifa=${code}`)
      await expect(page.getByRole('heading', { name: 'Inicio', level: 1 })).toBeVisible()
      await expect(page.getByText(code)).toHaveCount(0)
    } finally {
      await sql`delete from tenants where id = ${t.id}`
    }
  })
})

test.describe('vendedor', () => {
  test.use({ storageState: storageStatePath('seller') })

  test('ve "Tus números" y solo lo suyo', async ({ page }) => {
    await page.goto('/admin?rifa=D001')
    await expect(page.getByRole('heading', { name: 'Tus números', level: 1 })).toBeVisible()
    expect(toNumber(await statValue(page, 'reserved'))).toBeGreaterThanOrEqual(1)
    await expect(page.getByRole('region', { name: 'Por vendedor' })).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Resumen' }).getByText('Libres', { exact: true })).toHaveCount(0)
  })
})
