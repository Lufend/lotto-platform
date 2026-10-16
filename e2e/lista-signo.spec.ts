import { test, expect, type Page } from '@playwright/test'
import { config } from 'dotenv'
import postgres from 'postgres'
import { clearProxyCache } from './admin-helpers'

config({ path: '.env.test', quiet: true })

// Rifa con signo creada solo para estas pruebas (cliente demo); se borra por id al terminar.
const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1 })
test.describe.configure({ mode: 'serial' })

let raffleId: string | null = null

test.beforeAll(async () => {
  const [tenant] = await sql`select id from tenants where slug = 'demo'`
  await sql`delete from raffles where tenant_id = ${tenant.id} and code = 'DSIGN'`
  const [r] = await sql`
    insert into raffles (tenant_id, code, name, title, total_tickets, digits, start_from, draw_date,
                         is_active, is_ready_for_sale, is_sign, max_per_reservation)
    values (${tenant.id}, 'DSIGN', 'Rifa signo', 'Rifa signo', 100, 3, 1, now() + interval '30 days', true, true, true, 50)
    returning id`
  raffleId = r.id
  await sql`insert into raffle_price_packages (tenant_id, raffle_id, qty, total) values (${tenant.id}, ${r.id}, 1, 59)`
  await clearProxyCache() // rifa recién publicada: sin esperar el refresco del proxy
})

test.afterAll(async () => {
  if (raffleId) await sql`delete from raffles where id = ${raffleId}`
  await sql.end()
})

const bar = (page: Page) => page.getByRole('region', { name: 'Tu selección' })
const signSelect = (page: Page) => page.getByRole('combobox', { name: 'Signo' })

test('cambiar de signo no deja la lista como desactualizada', async ({ page }) => {
  test.setTimeout(45_000)
  await page.goto('/DSIGN-lista')
  await expect(page.getByRole('grid', { name: 'Boletos' }).getByRole('button', { name: '001', exact: true })).toBeVisible()
  await signSelect(page).selectOption({ label: 'Tauro' })
  await signSelect(page).selectOption({ label: 'Géminis' })
  await page.waitForTimeout(11_500)
  await expect(page.getByText('Lista desactualizada')).toHaveCount(0)
})

test('los resultados del buscador se limpian al cambiar de signo', async ({ page }) => {
  await page.goto('/DSIGN-lista')
  await page.getByRole('textbox', { name: 'Buscar número' }).fill('12')
  await page.getByRole('button', { name: 'Buscar', exact: true }).click()
  const results = page.getByRole('list', { name: 'Resultados de búsqueda' })
  await expect(results.getByRole('button', { name: '012', exact: true })).toBeVisible()
  await signSelect(page).selectOption({ label: 'Tauro' })
  await expect(results).toHaveCount(0)
})

test('una maquinita en curso no agrega números al cambiar de signo', async ({ page }) => {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  await page.route('**/api/raffles/*/random*', async (route) => {
    await gate
    await route.continue()
  })
  await page.goto('/DSIGN-lista')
  await expect(page.getByRole('grid', { name: 'Boletos' }).getByRole('button', { name: '001', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'MAQUINITA DE LA SUERTE' }).click()
  await page.getByRole('button', { name: '3', exact: true }).click()
  const req = page.waitForRequest('**/api/raffles/*/random*')
  await page.getByRole('button', { name: 'GIRAR' }).click()
  await req
  await signSelect(page).selectOption({ label: 'Tauro' })
  release()
  await page.waitForTimeout(2_000) // más que la animación de 1.2 s
  await expect(bar(page)).toHaveCount(0)
})
