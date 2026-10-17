import { test, expect, type Page } from '@playwright/test'
import { newTestSlug, siteUrl, sql } from './db'
import { deleteTestTenant } from './platform-helpers'
import { withTestIp } from './test-ip'
import { credentials, hasCredentials, submitLogin } from './admin-helpers'

// Proyecto `perf` (playwright.config.ts): corre DESPUÉS del resto de la suite, sin otras specs en paralelo, para
// que la medición no dependa de la carga de los demás workers y para que la siembra de 20 000 boletos no compita
// con ellas por la BD de staging.
test.use(withTestIp('perf'))

const grid = (page: Page) => page.getByRole('grid', { name: 'Boletos' })

// Cliente propio `e2e-<rand>` (host `<slug>.localhost`) con una rifa de 100 000 boletos, 6 dígitos, a la venta,
// con 20 000 pagados (n*5, como el seed de D100K), y dos de 1 000 000 (bloques de la cuadrícula). Limpieza: el
// cliente por id (cascada) en afterAll.
test.describe('lista 100K (rifa propia)', () => {
  test.describe.configure({ mode: 'serial' })
  const SLUG = newTestSlug()
  const SITE = siteUrl(SLUG)
  const CODE = 'R100K'
  const CODE_1M = 'R1M'
  const CODE_1M_HIDDEN = 'R1MH'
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
      // Rifas de un millón (7 dígitos) casi sin vender: solo se guardan los ocupados, así que cuestan unas filas.
      for (const [code, showTaken, sold] of [
        [CODE_1M, true, [100_001, 1_000_000]],
        [CODE_1M_HIDDEN, false, [1, 2, 3, 4, 5]],
      ] as const) {
        const [m] = await tx<{ id: string }[]>`insert into raffles(tenant_id, code, name, title, total_tickets, digits,
            start_from, draw_date, date_mode, is_active, is_ready_for_sale, opportunity_type, reservation_minutes, show_taken)
          values (${t.id}, ${code}, ${code}, ${'Rifa ' + code}, 1000000, 7, 1, now() + interval '30 days', 'DATE', true, true,
            'direct', 720, ${showTaken}) returning id`
        await tx`insert into raffle_price_packages(tenant_id, raffle_id, qty, total) values (${t.id}, ${m.id}, 1, 59)`
        const [mr] = await tx<{ id: string }[]>`insert into reservations(tenant_id, raffle_id, contact_id, idempotency_key, total)
          values (${t.id}, ${m.id}, ${c.id}, gen_random_uuid(), 0) returning id`
        await tx`insert into tickets(raffle_id, sign, number, tenant_id, reservation_id, contact_id, status, paid_at)
          select ${m.id}, 0, n, ${t.id}, ${mr.id}, ${c.id}, 'paid', now() from unnest(${sold as unknown as number[]}::int[]) as n`
      }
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

  test('1M: la cuadrícula va por bloques de 100 000', async ({ page }) => {
    await page.goto(`${SITE}/${CODE_1M}-lista`)
    const blocks = page.getByRole('combobox', { name: 'Bloque de boletos' })
    await expect(blocks.locator('option')).toHaveCount(10)
    await expect(blocks.locator('option').first()).toHaveText('0000001 – 0100000')
    await expect(grid(page).getByRole('button', { name: '0000001', exact: true })).toBeEnabled()
    await expect(page.getByRole('button', { name: 'Bloque anterior' })).toBeDisabled()
    await page.getByRole('button', { name: 'Bloque siguiente' }).click()
    await expect(blocks).toHaveValue('1')
    await expect(grid(page).getByRole('button', { name: '0100001', exact: true })).toBeDisabled()
    await blocks.selectOption({ label: '0900001 – 1000000' })
    await expect(grid(page).getByRole('button', { name: '0900001', exact: true })).toBeEnabled()
    await expect(page.getByRole('button', { name: 'Bloque siguiente' })).toBeDisabled()
    // Altura virtual acotada a un bloque (≈ 100 000 / columnas × 44 px), muy por debajo del tope de Firefox.
    const height = await grid(page).evaluate((el) => el.scrollHeight)
    expect(height).toBeLessThan(2_000_000)
  })

  test('1M con ocupados ocultos: bloques sobre los libres', async ({ page }) => {
    await page.goto(`${SITE}/${CODE_1M_HIDDEN}-lista`)
    const blocks = page.getByRole('combobox', { name: 'Bloque de boletos' })
    await expect(blocks.locator('option')).toHaveCount(10)
    await expect(blocks.locator('option').first()).toHaveText('0000006 – 0100005')
    await expect(grid(page).getByRole('button', { name: '0000006', exact: true })).toBeEnabled()
    await expect(grid(page).getByRole('button', { name: '0000005', exact: true })).toHaveCount(0)
  })

  test('rendimiento: primer boleto visible < 2000 ms con CPU ×4', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'CDP solo en Chromium')
    // Calentar (compilación en dev / caches del servidor) antes de medir.
    await page.goto(`${SITE}/${CODE}-lista`)
    await expect(grid(page).getByRole('button', { name: '000001', exact: true })).toBeVisible()
    await page.goto('about:blank')

    // Instante en que el boleto 000001 se pinta, medido en la página (desde el inicio de la navegación) con un
    // MutationObserver + requestAnimationFrame. Antes se medía con `expect(...).toBeVisible()` y Date.now():
    // el sondeo de `expect` espera 100, 250, 500 y 1000 ms entre intentos, así que el número saltaba por
    // escalones (≈ 1 s → ≈ 2 s si el boleto aparecía justo después de un intento) y la prueba fallaba sin que
    // la página fuera más lenta (medido hasta 2509 ms en dev tras la suite completa).
    await page.addInitScript(() => {
      const w = window as unknown as { __firstTicketAt?: number }
      const seen = () =>
        Array.from(document.querySelectorAll('[role="grid"] button')).some((b) => b.textContent === '000001')
      new MutationObserver((_, obs) => {
        if (w.__firstTicketAt !== undefined || !document.querySelector('[role="grid"] button') || !seen()) return
        obs.disconnect()
        requestAnimationFrame(() => {
          w.__firstTicketAt = performance.now()
        })
      }).observe(document, { childList: true, subtree: true })
    })
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    await page.goto(`${SITE}/${CODE}-lista`, { waitUntil: 'commit' })
    await page.waitForFunction(() => (window as { __firstTicketAt?: number }).__firstTicketAt !== undefined, null, {
      timeout: 15_000,
    })
    const ms = Math.round(await page.evaluate(() => (window as { __firstTicketAt?: number }).__firstTicketAt ?? NaN))
    await expect(grid(page).getByRole('button', { name: '000001', exact: true })).toBeVisible()
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    console.log(`[perf] 100K primer boleto visible: ${ms} ms (CPU ×4, ${process.env.E2E_PROD ? 'next start' : 'next dev'})`)
    test.info().annotations.push({ type: 'perf', description: `${ms} ms` })
    expect(ms).toBeLessThan(2000)
  })
})

// Exportación CSV real por la ruta del panel (`/admin/boletos/export` → `admin_export_tickets`, tramos en
// paralelo, páginas de 1000) sobre una rifa de 100 000 boletos vendidos. Siembra pesada (≈ 16 MB en staging): no
// corre en la suite normal; solo con un cliente de `scripts/perf-seed.ts` (`up --total 100000 --sold 1 --code E100K`):
//   PERF_EXPORT_SLUG=perf-xxxx npx playwright test e2e/perf.spec.ts --project=perf --no-deps -g exportación
// Entra como el superadmin E2E (vale en cualquier cliente) en el host del cliente `perf-*`.
test.describe('exportación CSV 100K (cliente perf-*)', () => {
  const SLUG = process.env.PERF_EXPORT_SLUG ?? ''
  const CODE = process.env.PERF_EXPORT_CODE ?? 'E100K'

  test('100 000 boletos < 30 s', async ({ page }) => {
    test.skip(!SLUG.startsWith('perf-'), 'Sin PERF_EXPORT_SLUG=perf-* (ver scripts/perf-seed.ts)')
    test.skip(!hasCredentials('super'), 'Sin usuario superadmin E2E')
    test.setTimeout(300_000)
    const site = siteUrl(SLUG)
    await page.goto(`${site}/admin/login?next=%2Fadmin%2Fboletos`)
    await submitLogin(page, credentials('super').email, credentials('super').password)
    await expect(page).not.toHaveURL(/\/admin\/login/)

    const runs: number[] = []
    for (let i = 0; i < 3; i++) {
      const t0 = Date.now()
      const res = await page.request.get(`${site}/admin/boletos/export?rifa=${CODE}`, { timeout: 120_000 })
      const body = await res.text()
      const ms = Date.now() - t0
      expect(res.status()).toBe(200)
      // Encabezado + una línea por boleto.
      const rows = body.split('\r\n').filter((l) => l.length > 0)
      const lines = rows.length
      expect(lines).toBe(100_001)
      // En orden de número y sin repetidos aunque los tramos se descarguen en paralelo.
      const nums = rows.slice(1).map((l) => Number(l.slice(0, l.indexOf(','))))
      expect(nums.every((n, i) => n === i + 1)).toBe(true)
      runs.push(ms)
      console.log(`[perf] exportación ${CODE}: ${ms} ms, ${(body.length / 1e6).toFixed(1)} MB, ${lines - 1} boletos`)
    }
    test.info().annotations.push({ type: 'perf', description: runs.map((ms) => `${ms} ms`).join(', ') })
    for (const ms of runs) expect(ms).toBeLessThan(30_000)
  })
})
