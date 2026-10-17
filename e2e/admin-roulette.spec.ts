import { test, expect, type Page } from '@playwright/test'
import { credentials, storageStatePath } from './admin-helpers'
import { demoTenantId, sql } from './db'
import { withTestIp } from './test-ip'

// Ruleta y ganadores sobre una rifa fija de esta spec en el cliente demo: DRULETA (inactiva, no se ve en el
// sitio), 100 boletos, con UN solo boleto pagado (el de esta spec). Así el giro siempre cae en ese boleto y
// las aserciones del titular son deterministas; no comparte boletos ni ganador con otras specs (D001 queda
// intacta). Limpieza: solo la rifa con este código Y el nombre/título de la fixture (nunca una rifa del
// usuario que se llamara igual), por id (cascada: boletos, apartados, giros, paquetes); de su auditoría solo
// las filas del usuario admin e2e; y el contacto de prueba.
const PHONE = '8990004141'
const CODE = 'DRULETA'
const FIXTURE_NAME = 'Rifa ruleta E2E'
test.describe.configure({ mode: 'serial' })
test.use(withTestIp('admin-roulette'))

let tenantId = ''
let adminUserId: string | null = null
const raffle = { id: '', start_from: 1, total_tickets: 100, digits: 3 }
const paidNumber = 37
const freeNumber = 58
let masked = ''

const pad = (n: number) => String(n).padStart(raffle.digits, '0')
/** El teléfono con cualquier formato (norte o centro). */
const phoneRe = () => new RegExp(PHONE.split('').join('\\D*'))

async function cleanup() {
  const old = await sql<{ id: string }[]>`
    select id from raffles
    where tenant_id = ${tenantId} and code = ${CODE} and name = ${FIXTURE_NAME} and title = ${FIXTURE_NAME}`
  for (const r of old) {
    if (adminUserId) {
      await sql`delete from audit_log
        where tenant_id = ${tenantId} and entity = 'raffle' and entity_id = ${r.id} and user_id = ${adminUserId}`
    }
    await sql`delete from raffles where tenant_id = ${tenantId} and id = ${r.id}`
  }
  await sql`delete from contacts where tenant_id = ${tenantId} and phone = ${PHONE}`
}

test.beforeAll(async () => {
  tenantId = await demoTenantId()
  const [u] = await sql<{ id: string }[]>`select id from auth.users where email = ${credentials('admin').email}`
  adminUserId = u?.id ?? null
  await cleanup()
  await sql.begin(async (tx) => {
    const [r] = await tx<{ id: string }[]>`
      insert into raffles (tenant_id, code, name, title, total_tickets, digits, start_from, draw_date, is_active, is_ready_for_sale)
      values (${tenantId}, ${CODE}, ${FIXTURE_NAME}, ${FIXTURE_NAME}, ${raffle.total_tickets}, ${raffle.digits},
              ${raffle.start_from}, now() + interval '15 days', false, false)
      returning id`
    raffle.id = r.id
    const [contact] = await tx<{ id: string }[]>`
      insert into contacts (tenant_id, phone, name, last_name, state)
      values (${tenantId}, ${PHONE}, 'PRUEBA', 'RULETA', 'JALISCO') returning id`
    const [res] = await tx<{ id: string }[]>`
      insert into reservations (tenant_id, raffle_id, contact_id, idempotency_key)
      values (${tenantId}, ${raffle.id}, ${contact.id}, gen_random_uuid()) returning id`
    await tx`
      insert into tickets (raffle_id, sign, number, tenant_id, reservation_id, contact_id, status, paid_at)
      values (${raffle.id}, 0, ${paidNumber}, ${tenantId}, ${res.id}, ${contact.id}, 'paid', now())`
    const [m] = await tx<{ v: string }[]>`select btrim(mask_name('PRUEBA') || ' ' || mask_name('RULETA')) as v`
    masked = m.v
  })
})

test.afterAll(async () => {
  if (tenantId) await cleanup()
})

const current = (page: Page) => page.getByRole('region', { name: 'Ganador actual' })

async function winnerRow() {
  const [r] = await sql`select winner_ticket, winner_name, winner_image from raffles where id = ${raffle.id}`
  return r
}

async function clearFromPanel(page: Page) {
  await current(page).getByRole('button', { name: 'Quitar ganador' }).click()
  const dlg = page.getByRole('dialog', { name: 'Quitar ganador' })
  await expect(dlg).toBeVisible()
  await dlg.getByRole('button', { name: 'Quitar' }).click()
  await expect(dlg).toHaveCount(0)
  await expect(page.getByText('DRULETA todavía no tiene ganador registrado.')).toBeVisible()
  expect(await winnerRow()).toMatchObject({ winner_ticket: null, winner_name: null, winner_image: null })
}

test.describe('admin', () => {
  test.use({ storageState: storageStatePath('admin') })

  test('girar → el único boleto pagado con titular completo → registrar → quitar', async ({ page }) => {
    await page.goto('/admin/ruleta?rifa=DRULETA')
    await expect(page.getByRole('heading', { name: 'Ruleta y ganadores', level: 1 })).toBeVisible()
    await expect(page.getByText('DRULETA todavía no tiene ganador registrado.')).toBeVisible()

    await page.getByRole('button', { name: 'GIRAR' }).click()
    const result = page.getByRole('region', { name: 'Resultado del giro' })
    await expect(result).toBeVisible({ timeout: 15_000 })
    // Único boleto pagado de la rifa: el giro siempre cae en él.
    await expect(result.getByText(pad(paidNumber), { exact: true })).toBeVisible()
    await expect(result.getByText('PRUEBA RULETA', { exact: true })).toBeVisible()
    await expect(result.getByText(phoneRe())).toBeVisible()
    // El giro queda en el historial (al detenerse la rueda).
    const history = page.getByRole('table', { name: 'Historial de giros' })
    await expect(history.getByRole('cell', { name: pad(paidNumber), exact: true }).first()).toBeVisible()
    const [draw] = await sql`select number, holder_masked from roulette_draws where raffle_id = ${raffle.id}`
    expect(draw).toMatchObject({ number: paidNumber, holder_masked: masked })

    await result.getByRole('button', { name: 'Registrar como ganador' }).click()
    await expect(current(page).getByText(pad(paidNumber), { exact: true })).toBeVisible()
    await expect(current(page)).toContainText(masked)
    const row = await winnerRow()
    expect(row.winner_ticket).toBe(pad(paidNumber))
    expect(row.winner_name).toBe(masked)
    // El nombre completo nunca se guarda para el sitio.
    expect(row.winner_name).not.toContain('PRUEBA')

    await clearFromPanel(page)
  })

  test('ganador por Lotería Nacional: número libre → "Número no vendido"; pagado → titular', async ({ page }) => {
    await page.goto('/admin/ruleta?rifa=DRULETA')
    const section = page.getByRole('region', { name: 'Ganador por Lotería Nacional' })
    await expect(section).toBeVisible()

    // Fuera de rango → error en español, sin consultar.
    await section.getByLabel('Número ganador').fill(String(raffle.start_from + raffle.total_tickets))
    await section.getByRole('button', { name: 'Buscar' }).click()
    await expect(section.getByRole('alert')).toContainText('Escribe un número entre')

    await section.getByLabel('Número ganador').fill(String(paidNumber))
    await section.getByRole('button', { name: 'Buscar' }).click()
    const found = section.getByRole('region', { name: 'Boleto encontrado' })
    await expect(found.getByText(pad(paidNumber), { exact: true })).toBeVisible()
    await expect(found.getByText('PRUEBA RULETA', { exact: true })).toBeVisible()
    await expect(found.getByText(phoneRe())).toBeVisible()

    await section.getByLabel('Número ganador').fill(String(freeNumber))
    await section.getByRole('button', { name: 'Buscar' }).click()
    await expect(found.getByText(pad(freeNumber), { exact: true })).toBeVisible()
    await expect(found.getByText('Número no vendido', { exact: true })).toBeVisible()
    await found.getByRole('button', { name: 'Registrar' }).click()

    await expect(current(page).getByText(pad(freeNumber), { exact: true })).toBeVisible()
    await expect(current(page)).toContainText('Número no vendido')
    expect(await winnerRow()).toMatchObject({ winner_ticket: pad(freeNumber), winner_name: 'Número no vendido' })

    await clearFromPanel(page)
  })
})

test.describe('vendedor', () => {
  test.use({ storageState: storageStatePath('seller') })

  test('no ve "Ruleta" y /admin/ruleta → acceso denegado', async ({ page }) => {
    await page.goto('/admin')
    const nav = page.getByRole('navigation', { name: 'Panel' })
    await expect(nav.getByRole('link', { name: 'Boletos' })).toBeVisible()
    await expect(nav.getByRole('link', { name: 'Ruleta' })).toHaveCount(0)
    await page.goto('/admin/ruleta')
    await expect(page).toHaveURL(/\/admin\/denegado$/)
  })
})
