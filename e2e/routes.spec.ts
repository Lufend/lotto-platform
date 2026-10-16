import { test, expect } from '@playwright/test'
import { config } from 'dotenv'
import postgres from 'postgres'
import { clearProxyCache } from './admin-helpers'

config({ path: '.env.test', quiet: true })

const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1 })
// Un solo worker: beforeAll/afterAll crean y borran la rifa DCLOSE una sola vez.
test.describe.configure({ mode: 'serial' })

let closedRaffleId: string | null = null
let futureClosedId: string | null = null

test.beforeAll(async () => {
  const [tenant] = await sql`select id from tenants where slug = 'demo'`
  await sql`delete from raffles where tenant_id = ${tenant.id} and code = 'DCLOSE'`
  const [r] = await sql`
    insert into raffles (tenant_id, code, name, title, total_tickets, digits, start_from, draw_date, is_active, is_ready_for_sale)
    values (${tenant.id}, 'DCLOSE', 'Rifa vencida', 'Rifa vencida', 100, 3, 1, now() - interval '1 day', true, true)
    returning id`
  closedRaffleId = r.id
  // Inactiva con sorteo lejano: ordena primero en listPublicRaffles pero está cerrada.
  await sql`delete from raffles where tenant_id = ${tenant.id} and code = 'DFUTOFF'`
  const [f] = await sql`
    insert into raffles (tenant_id, code, name, title, total_tickets, digits, start_from, draw_date, is_active, is_ready_for_sale)
    values (${tenant.id}, 'DFUTOFF', 'Rifa inactiva', 'Rifa inactiva', 100, 3, 1, now() + interval '3650 days', false, true)
    returning id`
  futureClosedId = f.id
  await clearProxyCache() // DCLOSE recién publicada: sin esperar el refresco del proxy
})

test.afterAll(async () => {
  if (closedRaffleId) await sql`delete from raffles where id = ${closedRaffleId}`
  if (futureClosedId) await sql`delete from raffles where id = ${futureClosedId}`
  await sql.end()
})

test('lista de la rifa demo (mayúsculas y minúsculas): 200', async ({ page }) => {
  for (const path of ['/D001-lista', '/d001-lista']) {
    const res = await page.goto(path)
    expect(res?.status(), path).toBe(200)
    await expect(page.getByText('Rifa demo').first()).toBeVisible()
  }
})

// Los 404 de páginas de rifa los decide el proxy (códigos publicados en caché) con un rewrite a una ruta
// sin coincidencia: status 404 real y la página no encontrada con el tema del cliente.
async function expectRealNotFound(page: import('@playwright/test').Page, path: string) {
  const res = await page.goto(path)
  expect(res?.status(), path).toBe(404)
  await expect(page.getByRole('heading', { name: 'Página no encontrada' })).toBeVisible()
  // Marco del cliente: encabezado del sitio y su título.
  await expect(page.locator('header').first()).toBeVisible()
  const [t] = await sql`select name from tenants where slug = 'demo'`
  await expect(page).toHaveTitle(t.name)
}

// Next rechaza el escape malformado con 400 antes de llegar a la página; el try/catch en la página
// es defensa en profundidad. Lo importante: nunca 500.
test('slug con escapes malformados: no es 500', async ({ page }) => {
  const res = await page.goto('/%E0%A4%A-lista')
  expect(res?.status()).toBeLessThan(500)
})

test('rifa inexistente: status 404', async ({ page }) => {
  await expectRealNotFound(page, '/ZZZ-lista')
})

test('página de rifa desconocida o retirada (/gracias): status 404', async ({ page }) => {
  await expectRealNotFound(page, '/D001-otra')
  await expectRealNotFound(page, '/D001-gracias?folio=DEMO123456')
})

test('alias de origen desactivado: status 404', async ({ page }) => {
  await expectRealNotFound(page, '/Dt001-lista')
})

test('pagos: cuentas con botón copiar', async ({ page }) => {
  await page.goto('/pagos')
  await expect(page.getByText('Tarjeta').first()).toBeVisible()
  await expect(page.getByRole('button', { name: /Copiar/ }).first()).toBeVisible()
})

test('rifa vencida redirige a /cerrado', async ({ page }) => {
  await page.goto('/DCLOSE-lista')
  await expect(page).toHaveURL(/\/cerrado$/)
  await expect(page.getByText('Esta rifa ya está cerrada')).toBeVisible()
})

test('páginas simples', async ({ page }) => {
  await page.goto('/agotados')
  await expect(page.getByText('Boletos agotados')).toBeVisible()
  await page.goto('/aviso-privacidad')
  await expect(page.getByRole('heading', { name: /privacidad/i })).toBeVisible()
})

test('home y encabezado apuntan a la rifa abierta aunque una cerrada ordene primero', async ({ page }) => {
  // DFUTOFF (inactiva, sorteo en 10 años) es la primera de listPublicRaffles. Otras specs pueden
  // crear rifas abiertas temporales (p. ej. DSIGN), así que se verifica que no se elija la cerrada.
  // Con dos o más rifas abiertas el inicio muestra tarjetas ("VER BOLETOS"); ninguna es de una cerrada.
  await page.goto('/')
  const ctas = page.getByRole('link', { name: /^(VER DISPONIBLES|VER BOLETOS)$/ })
  await expect(ctas.first()).toBeVisible()
  for (const cta of await ctas.all()) {
    await expect(cta).toHaveAttribute('href', /^\/[A-Za-z0-9]+-lista$/)
    await expect(cta).not.toHaveAttribute('href', '/DFUTOFF-lista')
    await expect(cta).not.toHaveAttribute('href', '/DCLOSE-lista')
  }
  for (const link of await page.getByRole('link', { name: 'SUBE TU PAGO' }).all()) {
    await expect(link).not.toHaveAttribute('href', '/DFUTOFF-verificador')
    await expect(link).not.toHaveAttribute('href', '/DCLOSE-verificador')
  }
})

test('/apple-touch-icon.png en el host demo: 404 real (no es archivo de public/)', async ({ request }) => {
  const res = await request.get('/apple-touch-icon.png')
  expect(res.status()).toBe(404)
  // Los archivos de public/ se siguen sirviendo para hosts conocidos.
  const svg = await request.get('/file.svg')
  expect(svg.status()).toBe(200)
  expect(svg.headers()['content-type']).toContain('image/svg+xml')
})

test('/api/contact y /api/tickets: GET → 405 (el teléfono no va en la URL)', async ({ request }) => {
  expect((await request.get('/api/contact?phone=8990000000')).status()).toBe(405)
  expect((await request.get('/api/tickets?raffleId=x&q=8990000000')).status()).toBe(405)
})

test('?n= del boleto solo acepta dígitos', async ({ page }) => {
  await page.goto('/D001-boleto?n=12abc')
  await expect(page.getByText('Ingresa un número de boleto')).toBeVisible()
})
