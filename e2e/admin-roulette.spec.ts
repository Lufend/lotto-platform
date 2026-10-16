import { test, expect, type Page } from '@playwright/test'
import postgres from 'postgres'
import { credentials, storageStatePath } from './admin-helpers'
import { lockResource, unlockResource } from './phone-lock'

// Ruleta y ganadores en la rifa demo D001. Crea un boleto pagado con un teléfono exclusivo de esta spec;
// la limpieza borra solo lo de ese teléfono, los giros y el audit_log que el admin e2e dejó en D001
// durante esta corrida (desde el `now()` de la BD tomado tras el candado: no se usa el reloj del runner), y restaura exactamente el ganador que D001 tenía antes. El ganador de D001 se
// serializa con public-winners.spec (candado 'D001-winner').
const PHONE = '8990004141'
const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1 })
test.describe.configure({ mode: 'serial' })

let tenantId = ''
let adminUserId: string | null = null
let raffle: { id: string; start_from: number; total_tickets: number; digits: number }
let saved: { winner_ticket: string | null; winner_name: string | null; winner_image: string | null } | null = null
let paidNumber = 0
let freeNumber = 0
let masked = ''
/** `now()` de la BD al tomar el candado (null = aún no; la limpieza por tiempo se omite). */
let startedAt: Date | null = null

const pad = (n: number) => String(n).padStart(raffle.digits, '0')
/** El teléfono con cualquier formato (norte o centro). */
const phoneRe = () => new RegExp(PHONE.split('').join('\\D*'))

async function cleanup() {
  if (adminUserId && startedAt) {
    await sql`
      delete from roulette_draws
      where tenant_id = ${tenantId} and raffle_id = ${raffle.id} and created_by = ${adminUserId} and created_at >= ${startedAt}`
    await sql`
      delete from audit_log
      where tenant_id = ${tenantId} and entity = 'raffle' and entity_id = ${raffle.id} and user_id = ${adminUserId}
        and created_at >= ${startedAt} and action in ('roulette_spin', 'set_winner', 'clear_winner')`
  }
  const contacts = await sql`select id from contacts where tenant_id = ${tenantId} and phone = ${PHONE}`
  const ids = contacts.map((c) => c.id as string)
  if (ids.length) {
    await sql`delete from roulette_draws where tenant_id = ${tenantId} and contact_id = any(${ids})`
    await sql`delete from tickets where tenant_id = ${tenantId} and contact_id = any(${ids})`
    await sql`delete from reservations where tenant_id = ${tenantId} and contact_id = any(${ids})`
    await sql`delete from contacts where tenant_id = ${tenantId} and id = any(${ids})`
  }
}

let locked = false

test.beforeAll(async () => {
  test.setTimeout(240_000)
  await lockResource('D001-winner', 200_000)
  locked = true
  const [clock] = await sql`select now() as now`
  startedAt = clock.now as Date
  const [t] = await sql`select id from tenants where slug = 'demo'`
  tenantId = t.id
  const [r] = await sql`
    select id, start_from, total_tickets, digits, is_sign, winner_ticket, winner_name, winner_image
    from raffles where tenant_id = ${tenantId} and code = 'D001'`
  raffle = { id: r.id, start_from: r.start_from, total_tickets: r.total_tickets, digits: r.digits }
  expect(r.is_sign, 'D001 no es por signo').toBe(false)
  saved = { winner_ticket: r.winner_ticket, winner_name: r.winner_name, winner_image: r.winner_image }
  const [u] = await sql`select id from auth.users where email = ${credentials('admin').email}`
  adminUserId = (u?.id as string) ?? null
  await cleanup()

  const free = await sql`
    select n from generate_series(${raffle.start_from}::int, ${raffle.start_from + raffle.total_tickets - 1}::int) n
    where not exists (select 1 from tickets t where t.raffle_id = ${raffle.id} and t.sign = 0 and t.number = n)
    order by random() limit 2`
  ;[paidNumber, freeNumber] = free.map((f) => f.n as number)

  const [contact] = await sql`
    insert into contacts (tenant_id, phone, name, last_name, state)
    values (${tenantId}, ${PHONE}, 'PRUEBA', 'RULETA', 'JALISCO') returning id`
  const [res] = await sql`
    insert into reservations (tenant_id, raffle_id, contact_id, idempotency_key)
    values (${tenantId}, ${raffle.id}, ${contact.id}, gen_random_uuid()) returning id`
  await sql`
    insert into tickets (raffle_id, sign, number, tenant_id, reservation_id, contact_id, status, paid_at)
    values (${raffle.id}, 0, ${paidNumber}, ${tenantId}, ${res.id}, ${contact.id}, 'paid', now())`
  const [m] = await sql`select btrim(mask_name('PRUEBA') || ' ' || mask_name('RULETA')) as v`
  masked = m.v
})

test.afterAll(async () => {
  try {
    if (saved && raffle) {
      await sql`
        update raffles set winner_ticket = ${saved.winner_ticket}, winner_name = ${saved.winner_name},
          winner_image = ${saved.winner_image}
        where id = ${raffle.id}`
    }
    await cleanup()
  } finally {
    if (locked) unlockResource('D001-winner')
    await sql.end()
  }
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
  await expect(page.getByText('D001 todavía no tiene ganador registrado.')).toBeVisible()
  expect(await winnerRow()).toMatchObject({ winner_ticket: null, winner_name: null, winner_image: null })
}

test.describe('admin', () => {
  test.use({ storageState: storageStatePath('admin') })

  test('girar → número pagado con titular completo → registrar → quitar', async ({ page }) => {
    // Parte sin ganador para que el flujo sea determinista (afterAll restaura el original).
    await sql`update raffles set winner_ticket = null, winner_name = null, winner_image = null where id = ${raffle.id}`
    await page.goto('/admin/ruleta?rifa=D001')
    await expect(page.getByRole('heading', { name: 'Ruleta y ganadores', level: 1 })).toBeVisible()
    await expect(page.getByText('D001 todavía no tiene ganador registrado.')).toBeVisible()

    await page.getByRole('button', { name: 'GIRAR' }).click()
    const result = page.getByRole('region', { name: 'Resultado del giro' })
    await expect(result).toBeVisible({ timeout: 15_000 })
    const shown = (await result.getByText(new RegExp(`^\\d{${raffle.digits}}$`)).textContent())!.trim()
    const number = Number(shown)
    // Es un boleto pagado de D001 (otras specs en paralelo pueden tener boletos pagados también).
    const [paid] = await sql`select 1 from tickets where raffle_id = ${raffle.id} and sign = 0 and number = ${number} and status = 'paid'`
    expect(paid, `el ${shown} está pagado`).toBeTruthy()
    if (number === paidNumber) {
      await expect(result.getByText('PRUEBA RULETA', { exact: true })).toBeVisible()
      await expect(result.getByText(phoneRe())).toBeVisible()
    }
    // El giro queda en el historial (al detenerse la rueda).
    const history = page.getByRole('table', { name: 'Historial de giros' })
    await expect(history.getByRole('cell', { name: shown, exact: true }).first()).toBeVisible()

    await result.getByRole('button', { name: 'Registrar como ganador' }).click()
    await expect(current(page).getByText(shown, { exact: true })).toBeVisible()
    const row = await winnerRow()
    expect(row.winner_ticket).toBe(shown)
    if (number === paidNumber) {
      expect(row.winner_name).toBe(masked)
      await expect(current(page)).toContainText(masked)
      // El nombre completo nunca se guarda para el sitio.
      expect(row.winner_name).not.toContain('PRUEBA')
    }

    await clearFromPanel(page)
  })

  test('ganador por Lotería Nacional: número libre → "Número no vendido"; pagado → titular', async ({ page }) => {
    await page.goto('/admin/ruleta?rifa=D001')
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
