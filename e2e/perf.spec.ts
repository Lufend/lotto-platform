import { test, expect, type Page } from '@playwright/test'
import { newTestSlug, siteUrl, sql } from './db'
import { deleteTestTenant } from './platform-helpers'
import { withTestIp } from './test-ip'

// Proyecto `perf` (playwright.config.ts): corre DESPUÉS del resto de la suite, sin otras specs en paralelo, para
// que la medición no dependa de la carga de los demás workers y para que la siembra de 20 000 boletos no compita
// con ellas por la BD de staging.
test.use(withTestIp('perf'))

const grid = (page: Page) => page.getByRole('grid', { name: 'Boletos' })

// Cliente propio `e2e-<rand>` (host `<slug>.localhost`) con una rifa de 100 000 boletos, 6 dígitos, a la venta,
// con 20 000 pagados (n*5, como el seed de D100K). Limpieza: el cliente por id (cascada) en afterAll.
test.describe('lista 100K (rifa propia)', () => {
  test.describe.configure({ mode: 'serial' })
  const SLUG = newTestSlug()
  const SITE = siteUrl(SLUG)
  const CODE = 'R100K'
  let tenantId: string | null = null

  test.beforeAll(async () => {
    tenantId = await sql.begin(async (tx) => {
      const [t] = await tx<{ id: string }[]>`insert into tenants(slug, name) values (${SLUG}, 'Rifas 100K E2E') returning id`
      const [r] = await tx<{ id: string }[]>`insert into raffles(tenant_id, code, name, title, total_tickets, digits, start_from,
          draw_date, date_mode, is_active, is_ready_for_sale, opportunity_type, reservation_minutes, show_taken)
        values (${t.id}, ${CODE}, ${CODE}, 'Rifa 100K E2E', 100000, 6, 1, now() + interval '30 days', 'DATE', true, true,
          'direct', 720, true) returning id`
      await tx`insert into raffle_price_packages(tenant_id, raffle_id, qty, total) values (${t.id}, ${r.id}, 1, 59)`
      const [c] = await tx<{ id: string }[]>`insert into contacts(tenant_id, phone, name, last_name, state)
        values (${t.id}, '8990009998', 'COMPRADOR', 'E2E', 'TAMAULIPAS') returning id`
      const [res] = await tx<{ id: string }[]>`insert into reservations(tenant_id, raffle_id, contact_id, idempotency_key, total)
        values (${t.id}, ${r.id}, ${c.id}, gen_random_uuid(), 0) returning id`
      await tx`insert into tickets(raffle_id, sign, number, tenant_id, reservation_id, contact_id, status, paid_at)
        select ${r.id}, 0, n * 5, ${t.id}, ${res.id}, ${c.id}, 'paid', now() from generate_series(1, 20000) as n`
      return t.id
    })
  })

  test.afterAll(async () => {
    if (tenantId) await deleteTestTenant(tenantId)
  })

  test('ocupados: 000005 tiene aria-disabled', async ({ page }) => {
    await page.goto(`${SITE}/${CODE}-lista`)
    const cell = grid(page).getByRole('button', { name: '000005', exact: true })
    await expect(cell).toHaveAttribute('aria-disabled', 'true')
    await expect(cell).toBeDisabled()
    await expect(grid(page).getByRole('button', { name: '000001', exact: true })).toBeEnabled()
  })

  test('rendimiento: primer boleto visible < 2000 ms con CPU ×4', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'CDP solo en Chromium')
    // Calentar (compilación en dev / caches del servidor) antes de medir.
    await page.goto(`${SITE}/${CODE}-lista`)
    await expect(grid(page).getByRole('button', { name: '000001', exact: true })).toBeVisible()
    await page.goto('about:blank')

    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    const t0 = Date.now()
    await page.goto(`${SITE}/${CODE}-lista`, { waitUntil: 'commit' })
    await expect(grid(page).getByRole('button', { name: '000001', exact: true })).toBeVisible({ timeout: 15_000 })
    const ms = Date.now() - t0
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    console.log(`[perf] 100K primer boleto visible: ${ms} ms (CPU ×4, ${process.env.E2E_PROD ? 'next start' : 'next dev'})`)
    test.info().annotations.push({ type: 'perf', description: `${ms} ms` })
    expect(ms).toBeLessThan(2000)
  })
})
