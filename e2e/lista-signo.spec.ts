import { test, expect, type Page, type WebSocket } from '@playwright/test'
import { createSiteTenant, newTestSlug, siteUrl, sql } from './db'
import { hydrated } from './admin-helpers'
import { deleteTestTenant } from './platform-helpers'
import { withTestIp } from './test-ip'

// Rifa con signo DSIGN en un cliente propio `e2e-<rand>` (no en demo); se borra el cliente por id al terminar.
const SLUG = newTestSlug()
test.describe.configure({ mode: 'serial' })
test.use({ baseURL: siteUrl(SLUG), ...withTestIp('lista-signo') })

let tenantId: string | null = null
let raffleId = ''

test.beforeAll(async () => {
  const t = await createSiteTenant('Rifas Signo E2E', SLUG)
  tenantId = t.id
  const [r] = await sql<{ id: string }[]>`
    insert into raffles (tenant_id, code, name, title, total_tickets, digits, start_from, draw_date,
                         is_active, is_ready_for_sale, is_sign, max_per_reservation)
    values (${t.id}, 'DSIGN', 'Rifa signo', 'Rifa signo', 100, 3, 1, now() + interval '30 days', true, true, true, 50)
    returning id`
  raffleId = r.id
  await sql`insert into raffle_price_packages (tenant_id, raffle_id, qty, total) values (${t.id}, ${r.id}, 1, 59)`
})

test.afterAll(async () => {
  if (tenantId) await deleteTestTenant(tenantId)
})

const bar = (page: Page) => page.getByRole('region', { name: 'Tu selección' })
const signSelect = (page: Page) => page.getByRole('combobox', { name: 'Signo' })
const grid = (page: Page) => page.getByRole('grid', { name: 'Boletos' })

/** Cuenta los `phx_join` al canal Realtime de la rifa y sus confirmaciones (`phx_reply` ok). */
function watchJoins(page: Page) {
  const topic = `realtime:raffle:${raffleId}`
  const state = { joins: 0, joined: 0 }
  page.on('websocket', (ws: WebSocket) => {
    ws.on('framesent', (f) => {
      const text = String(f.payload)
      if (text.includes(topic) && text.includes('phx_join')) state.joins++
    })
    ws.on('framereceived', (f) => {
      const text = String(f.payload)
      if (text.includes(topic) && text.includes('phx_reply') && text.includes('"ok"')) state.joined++
    })
  })
  return state
}

test('cambiar de signo no vuelve a suscribir el canal ni deja la lista como desactualizada', async ({ page }) => {
  // Reloj falso: el aviso "Lista desactualizada" sale si el canal pasa 10 s sin estar suscrito; se adelanta
  // el reloj en vez de esperar 10 s reales.
  await page.clock.install()
  const ws = watchJoins(page)
  await page.goto('/DSIGN-lista')
  await expect(grid(page).getByRole('button', { name: '001', exact: true })).toBeVisible()
  await expect.poll(() => ws.joined, { message: 'el canal Realtime de la rifa se suscribe' }).toBe(1)
  await signSelect(page).selectOption({ label: 'Tauro' })
  await signSelect(page).selectOption({ label: 'Géminis' })
  await expect(grid(page).getByRole('button', { name: '001', exact: true })).toBeVisible()
  await page.clock.runFor(11_500)
  await expect(page.getByText('Lista desactualizada')).toHaveCount(0)
  expect(ws.joins).toBe(1)
})

test('los resultados del buscador se limpian al cambiar de signo', async ({ page }) => {
  await page.goto('/DSIGN-lista')
  await hydrated(page.getByRole('button', { name: 'Buscar', exact: true }))
  await page.getByRole('textbox', { name: 'Buscar número' }).fill('12')
  await page.getByRole('button', { name: 'Buscar', exact: true }).click()
  const results = page.getByRole('list', { name: 'Resultados de búsqueda' })
  await expect(results.getByRole('button', { name: '012', exact: true })).toBeVisible()
  await signSelect(page).selectOption({ label: 'Tauro' })
  await expect(results).toHaveCount(0)
})

test('una maquinita en curso no agrega números al cambiar de signo', async ({ page }) => {
  // Sin animación: si la respuesta llegara a procesarse, los números se agregarían en el acto.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  await page.route('**/api/raffles/*/random*', async (route) => {
    await gate
    await route.continue()
  })
  await page.goto('/DSIGN-lista')
  await expect(grid(page).getByRole('button', { name: '001', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'MAQUINITA DE LA SUERTE' }).click()
  await page.getByRole('button', { name: '3', exact: true }).click()
  const req = page.waitForRequest('**/api/raffles/*/random*')
  await page.getByRole('button', { name: 'GIRAR' }).click()
  const sent = await req
  // Cambiar de signo remonta la maquinita (key={sign}) y cancela su fetch: esa misma petición termina como
  // abortada, así que su respuesta nunca llega a la página (no hay nada que esperar después).
  const aborted = page.waitForEvent('requestfailed', { predicate: (r) => r === sent })
  await signSelect(page).selectOption({ label: 'Tauro' })
  release()
  expect((await aborted).failure()?.errorText).toMatch(/ABORTED|cancel/i)
  await expect(bar(page)).toHaveCount(0)
  // Y la selección sigue funcionando: un clic agrega exactamente ese número.
  const cell = grid(page).getByRole('button', { name: '001', exact: true })
  await cell.click()
  await expect(cell).toHaveAttribute('aria-pressed', 'true')
  await expect(bar(page).getByRole('button', { name: /^Quitar / })).toHaveCount(1)
})
