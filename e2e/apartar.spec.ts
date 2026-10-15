import { test, expect, type Page } from '@playwright/test'
import { config } from 'dotenv'
import postgres from 'postgres'
import { lockTestPhone, unlockTestPhone } from './phone-lock'

config({ path: '.env.test', quiet: true })

// Teléfono de prueba: afterEach borra solo lo de este teléfono en el cliente demo.
const PHONE = '8990001234'
const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1 })
// Comparten teléfono (y el límite de apartados por teléfono): en serie.
test.describe.configure({ mode: 'serial' })

let tenantId = ''
let raffle: { id: string; start_from: number; total_tickets: number; digits: number }

test.beforeAll(async () => {
  test.setTimeout(180_000) // puede esperar a que verificador.spec.ts libere el teléfono
  await lockTestPhone(PHONE)
  const [t] = await sql`select id from tenants where slug = 'demo'`
  tenantId = t.id
  const [r] = await sql`
    select id, start_from, total_tickets, digits from raffles where tenant_id = ${tenantId} and code = 'D001'`
  raffle = r as typeof raffle
})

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

test.beforeEach(cleanup)
test.afterEach(cleanup)
test.afterAll(async () => {
  unlockTestPhone(PHONE)
  await sql.end()
})

/** `k` números libres al azar de D001 (para no chocar con otras pruebas). */
async function freeNumbers(k: number): Promise<number[]> {
  const rows = await sql`
    select n from generate_series(${raffle.start_from}::int, ${raffle.start_from + raffle.total_tickets - 1}::int) n
    where not exists (select 1 from tickets t where t.raffle_id = ${raffle.id} and t.sign = 0 and t.number = n)
    order by random() limit ${k}`
  return rows.map((r) => r.n as number).sort((a, b) => a - b)
}

const fmt = (n: number) => String(n).padStart(raffle.digits, '0')
const bar = (page: Page) => page.getByRole('region', { name: 'Tu selección' })
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Apartar boletos' })

async function select(page: Page, n: number) {
  await page.getByRole('textbox', { name: 'Buscar número' }).fill(fmt(n))
  await page.getByRole('button', { name: 'Buscar', exact: true }).click()
  const hit = page.getByRole('list', { name: 'Resultados de búsqueda' }).getByRole('button', { name: fmt(n), exact: true })
  await hit.click()
  await expect(hit).toHaveAttribute('aria-pressed', 'true')
}

async function openModal(page: Page) {
  await bar(page).getByRole('button', { name: 'APARTAR' }).click()
  await expect(dialog(page)).toBeVisible()
  await expect(dialog(page).getByLabel('Teléfono')).toBeFocused()
}

async function fillForm(page: Page) {
  const d = dialog(page)
  await d.getByLabel('Teléfono').fill(PHONE)
  await d.getByLabel('Nombre').fill('Prueba')
  await d.getByLabel('Apellido').fill('E2E')
  await d.getByLabel('Estado').selectOption('TAMAULIPAS')
}

test('apartar 2 → Apartados + cuentas y cargador en la ventana (sin WhatsApp); al volver muestra los apartados sin pagar', async ({ page }) => {
  test.setTimeout(60_000)
  let waHits = 0
  await page.route('https://api.whatsapp.com/**', (r) => {
    waHits++
    return r.fulfill({ body: 'ok' })
  })
  const [a, b, c] = await freeNumbers(3)
  await page.goto('/D001-lista')
  await select(page, a)
  await select(page, b)
  await openModal(page)
  await fillForm(page)
  await dialog(page).getByRole('button', { name: 'APARTAR' }).click()

  const ok = dialog(page).getByRole('region', { name: 'Apartados' })
  await expect(ok.getByText(fmt(a), { exact: true })).toBeVisible()
  await expect(ok.getByText(fmt(b), { exact: true })).toBeVisible()
  await expect(dialog(page).getByText('2 BOLETOS POR $118')).toBeVisible()
  const pay = dialog(page).getByRole('region', { name: 'Paga y sube tu comprobante' })
  await expect(pay).toBeVisible()
  await expect(pay.getByText(/^Tienes .+ para subir tu comprobante\.$/)).toBeVisible()
  await expect(pay.getByRole('button', { name: /^Copiar / }).first()).toBeVisible()
  await expect(pay.getByRole('region', { name: 'Subir comprobante de pago' })).toBeVisible()
  await expect(dialog(page).getByRole('link', { name: /WHATSAPP/i })).toHaveCount(0)
  // Sin redirección automática: la ventana sigue abierta en la lista.
  await page.waitForTimeout(2_000)
  await expect(dialog(page)).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/D001-lista')
  expect(waHits).toBe(0)
  await dialog(page).getByRole('button', { name: 'Cerrar' }).click()

  // Reabrir con el mismo teléfono: autollenado y aviso de apartados sin pagar.
  await page.goto('/D001-lista')
  await select(page, c)
  await openModal(page)
  await dialog(page).getByLabel('Teléfono').fill(PHONE)
  await expect(dialog(page).getByText('Tienes 2 boletos apartados sin pagar')).toBeVisible()
  await expect(dialog(page).getByLabel('Nombre')).toHaveValue('PRUEBA')
  await expect(dialog(page).getByLabel('Apellido')).toHaveValue('E2E')
  await expect(dialog(page).getByLabel('Estado')).toHaveValue('TAMAULIPAS')
})

test('doble clic en APARTAR envía un solo POST; al cerrar se limpia la selección', async ({ page }) => {
  await page.route('https://api.whatsapp.com/**', (r) => r.fulfill({ body: 'ok' }))
  await page.clock.install()
  const [a] = await freeNumbers(1)
  await page.goto('/D001-lista')
  await select(page, a)
  await openModal(page)
  await fillForm(page)
  let posts = 0
  page.on('request', (req) => {
    if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/reserve') posts++
  })
  const first = page.waitForRequest((req) => req.method() === 'POST' && req.url().endsWith('/api/reserve'))
  // Congela los timers (sin redirección automática) para poder cerrar el modal.
  await page.clock.pauseAt(Date.now() + 100)
  await dialog(page).getByRole('button', { name: 'APARTAR' }).dblclick()
  await first
  await expect(dialog(page).getByRole('region', { name: 'Apartados' }).getByText(fmt(a), { exact: true })).toBeVisible()
  expect(posts).toBe(1)

  const refreshed = page.waitForRequest((req) => req.url().includes('/bitmap'))
  await dialog(page).getByRole('button', { name: 'Cerrar' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(bar(page)).toHaveCount(0)
  await refreshed
  expect(posts).toBe(1)
})

test('número tomado entre la selección y el envío → Reemplazados', async ({ page }) => {
  await page.route('https://api.whatsapp.com/**', (r) => r.fulfill({ body: 'ok' }))
  const [a, b] = await freeNumbers(2)
  await page.goto('/D001-lista')
  await select(page, a)
  await select(page, b)
  await openModal(page)
  await fillForm(page)

  // Alguien más (aquí: un apartado directo en la BD) toma `a` antes de enviar.
  const [contact] = await sql`
    insert into contacts (tenant_id, phone, name, last_name, state)
    values (${tenantId}, ${PHONE}, 'OTRO', 'E2E', 'TAMAULIPAS')
    on conflict (tenant_id, phone) do update set name = excluded.name
    returning id`
  const [res] = await sql`
    insert into reservations (tenant_id, raffle_id, contact_id, idempotency_key)
    values (${tenantId}, ${raffle.id}, ${contact.id}, gen_random_uuid()) returning id`
  await sql`
    insert into tickets (raffle_id, sign, number, tenant_id, reservation_id, contact_id, status)
    values (${raffle.id}, 0, ${a}, ${tenantId}, ${res.id}, ${contact.id}, 'reserved')`

  await dialog(page).getByRole('button', { name: 'APARTAR' }).click()
  const replaced = dialog(page).getByRole('region', { name: 'Reemplazados (alguien más los apartó)' })
  await expect(replaced.getByText(new RegExp(`^${fmt(a)} → \\d{${raffle.digits}}$`))).toBeVisible()
  await expect(dialog(page).getByRole('region', { name: 'Apartados' }).getByText(fmt(b), { exact: true })).toBeVisible()
})

test('error del servidor: muestra el mensaje y el reintento usa la misma llave', async ({ page }) => {
  await page.route('https://api.whatsapp.com/**', (r) => r.fulfill({ body: 'ok' }))
  const keys: string[] = []
  await page.route('**/api/reserve', async (route) => {
    keys.push((route.request().postDataJSON() as { idempotencyKey: string }).idempotencyKey)
    if (keys.length === 1) {
      await route.fulfill({ status: 429, json: { error: 'rate_limited', message: 'Demasiados intentos, espera un minuto.' } })
    } else {
      await route.continue()
    }
  })
  const [a] = await freeNumbers(1)
  await page.goto('/D001-lista')
  await select(page, a)
  await openModal(page)
  await fillForm(page)
  await dialog(page).getByRole('button', { name: 'APARTAR' }).click()
  await expect(dialog(page).getByRole('alert')).toHaveText('Demasiados intentos, espera un minuto.')
  await dialog(page).getByRole('button', { name: 'APARTAR' }).click()
  await expect(dialog(page).getByRole('region', { name: 'Apartados' }).getByText(fmt(a), { exact: true })).toBeVisible()
  expect(keys).toHaveLength(2)
  expect(keys[1]).toBe(keys[0])
  // El cliente demo no habilita show_folio: el resultado no muestra el folio.
  await expect(dialog(page).getByText(/Folio:/)).toHaveCount(0)
})

test('rifa cerrada al apartar: muestra el aviso y lleva a /cerrado', async ({ page }) => {
  await page.route('**/api/reserve', (route) =>
    route.fulfill({ status: 409, json: { error: 'closed', message: 'Esta rifa ya está cerrada.' } }),
  )
  const [a] = await freeNumbers(1)
  await page.goto('/D001-lista')
  await select(page, a)
  await openModal(page)
  await fillForm(page)
  await dialog(page).getByRole('button', { name: 'APARTAR' }).click()
  await expect(dialog(page).getByRole('alert')).toHaveText('Esta rifa ya está cerrada.')
  await expect(page).toHaveURL(/\/cerrado$/, { timeout: 10_000 })
})

test('Escape cierra y devuelve el foco a APARTAR; el botón de WhatsApp se oculta con la selección', async ({ page }) => {
  const [a] = await freeNumbers(1)
  await page.goto('/D001-lista')
  const fab = page.getByRole('link', { name: 'WhatsApp', exact: true })
  await expect(fab).toBeVisible()
  await select(page, a)
  await expect(fab).toBeHidden()
  await openModal(page)
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(bar(page).getByRole('button', { name: 'APARTAR' })).toBeFocused()
  // Cerrar sin apartar conserva la selección.
  await expect(bar(page).getByText(fmt(a))).toBeVisible()
  await bar(page).getByRole('button', { name: `Quitar ${fmt(a)}` }).click()
  await expect(fab).toBeVisible()
})

test('si el navegador cierra el diálogo durante el envío se reabre y muestra el resultado', async ({ page }) => {
  await page.route('https://api.whatsapp.com/**', (r) => r.fulfill({ body: 'ok' }))
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  await page.route('**/api/reserve', async (route) => {
    await gate
    await route.continue()
  })
  const [a] = await freeNumbers(1)
  await page.goto('/D001-lista')
  await select(page, a)
  await openModal(page)
  await fillForm(page)
  const sent = page.waitForRequest((req) => req.method() === 'POST' && req.url().endsWith('/api/reserve'))
  await dialog(page).getByRole('button', { name: 'APARTAR' }).click()
  await sent
  await page.evaluate(() => document.querySelector('dialog')!.close())
  await expect(dialog(page)).toBeVisible()
  expect(await page.evaluate(() => document.querySelector('dialog')!.matches(':modal'))).toBe(true)
  release()
  await expect(dialog(page).getByRole('region', { name: 'Apartados' }).getByText(fmt(a), { exact: true })).toBeVisible()
})

test('cerrar (incluso por el navegador) tras el resultado limpia la selección y no navega', async ({ page }) => {
  let waHits = 0
  await page.route('https://api.whatsapp.com/**', (r) => {
    waHits++
    return r.fulfill({ body: 'ok' })
  })
  await page.clock.install()
  const [a] = await freeNumbers(1)
  await page.goto('/D001-lista')
  await select(page, a)
  await openModal(page)
  await fillForm(page)
  await page.clock.pauseAt(Date.now() + 100)
  await dialog(page).getByRole('button', { name: 'APARTAR' }).click()
  await expect(dialog(page).getByRole('region', { name: 'Paga y sube tu comprobante' })).toBeVisible()
  // Cierre nativo (fuera de React): debe sincronizar estado y scroll.
  await page.evaluate(() => document.querySelector('dialog')!.close())
  await expect(dialog(page)).toHaveCount(0)
  await expect(bar(page)).toHaveCount(0)
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('')
  await page.clock.runFor(2_000)
  await page.waitForTimeout(500)
  expect(waHits).toBe(0)
  expect(new URL(page.url()).pathname).toBe('/D001-lista')
})
