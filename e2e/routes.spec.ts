import { test, expect } from '@playwright/test'
import { config } from 'dotenv'
import postgres from 'postgres'

config({ path: '.env.test', quiet: true })

const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1 })
// Un solo worker: beforeAll/afterAll crean y borran la rifa DCLOSE una sola vez.
test.describe.configure({ mode: 'serial' })

let closedRaffleId: string | null = null

test.beforeAll(async () => {
  const [tenant] = await sql`select id from tenants where slug = 'demo'`
  await sql`delete from raffles where tenant_id = ${tenant.id} and code = 'DCLOSE'`
  const [r] = await sql`
    insert into raffles (tenant_id, code, name, title, total_tickets, digits, start_from, draw_date, is_active, is_ready_for_sale)
    values (${tenant.id}, 'DCLOSE', 'Rifa vencida', 'Rifa vencida', 100, 3, 1, now() - interval '1 day', true, true)
    returning id`
  closedRaffleId = r.id
})

test.afterAll(async () => {
  if (closedRaffleId) await sql`delete from raffles where id = ${closedRaffleId}`
  await sql.end()
})

test('lista de la rifa demo (mayúsculas y minúsculas)', async ({ page }) => {
  for (const path of ['/D001-lista', '/d001-lista']) {
    await page.goto(path)
    await expect(page.getByText('Rifa demo').first()).toBeVisible()
  }
})

// Nota: por el streaming, las páginas not-found responden HTTP 200 con noindex (soft 404, aceptado);
// por eso se verifica el texto y no el status.
// Next rechaza el escape malformado con 400 antes de llegar a la página; el try/catch en la página
// es defensa en profundidad. Lo importante: nunca 500.
test('slug con escapes malformados: no es 500', async ({ page }) => {
  const res = await page.goto('/%E0%A4%A-lista')
  expect(res?.status()).toBeLessThan(500)
})

test('rifa inexistente: 404', async ({ page }) => {
  // Con streaming (Suspense en el layout) la cabecera ya salió con 200; Next añade noindex.
  await page.goto('/ZZZ-lista')
  await expect(page.getByText('Página no encontrada')).toBeVisible()
})

test('alias de origen desactivado: 404', async ({ page }) => {
  await page.goto('/Dt001-lista')
  await expect(page.getByText('Página no encontrada')).toBeVisible()
})

test('pagos: cuentas con botón copiar', async ({ page }) => {
  await page.goto('/pagos')
  await expect(page.getByText('Tarjeta').first()).toBeVisible()
  await expect(page.getByRole('button', { name: /Copiar/ }).first()).toBeVisible()
})

test('gracias muestra el folio', async ({ page }) => {
  await page.goto('/D001-gracias?folio=DEMO123456')
  await expect(page.getByText('DEMO123456')).toBeVisible()
  await expect(page.getByRole('link', { name: 'IR A PAGAR' })).toHaveAttribute('href', '/pagos')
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
