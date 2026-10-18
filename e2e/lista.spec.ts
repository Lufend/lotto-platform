import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { demoTenantId, freeNumbers, sql } from './db'
import { hydrated } from './admin-helpers'
import { clearIpLimits, testIp, withTestIp } from './test-ip'

test.use(withTestIp('lista'))

const grid = (page: Page) => page.getByRole('grid', { name: 'Boletos' })
const bar = (page: Page) => page.getByRole('region', { name: 'Tu selección' })

test.describe('lista D001', () => {
  test('10 recargas normales desde una IP → el mapa de ocupados responde 200 cada vez (read:poll)', async ({ browser }, info) => {
    const ip = testIp('lista-recargas', info)
    const ctx = await browser.newContext({ baseURL: 'http://demo.localhost:3000', extraHTTPHeaders: { 'x-forwarded-for': ip } })
    const page = await ctx.newPage()
    try {
      for (let i = 0; i < 10; i++) {
        const bitmap = page.waitForResponse((r) => /\/api\/raffles\/[^/]+\/bitmap/.test(r.url()))
        if (i === 0) await page.goto('/D001-lista')
        else await page.reload()
        expect((await bitmap).status()).toBe(200)
        await expect(grid(page).getByRole('button', { name: '00001', exact: true })).toBeVisible()
      }
    } finally {
      await ctx.close()
      await clearIpLimits(ip)
    }
  })

  test('clic en un boleto libre → barra 1 BOLETO POR $59', async ({ page }) => {
    await page.goto('/D001-lista')
    await expect(page.getByRole('heading', { level: 1, name: /Rifa demo/i })).toBeVisible()
    await expect(page.getByText('HAZ CLICK ABAJO EN TU NÚMERO DE LA SUERTE')).toBeVisible()
    await expect(page.getByText('1 BOLETO POR $59').first()).toBeVisible() // tabla de precios
    // '00001' si está libre; si no, el primer boleto libre visible.
    let cell = grid(page).getByRole('button', { name: '00001', exact: true })
    await expect(cell).toBeVisible()
    if ((await cell.getAttribute('aria-disabled')) === 'true') {
      cell = grid(page).locator('button:not([disabled])').first()
    }
    const label = (await cell.textContent())!.trim()
    await cell.click()
    await expect(cell).toHaveAttribute('aria-pressed', 'true')
    await expect(bar(page).getByText('1 BOLETO POR $59')).toBeVisible()
    await expect(bar(page).getByRole('button', { name: `Quitar ${label}` })).toBeVisible()
    // segundo clic deselecciona y la barra desaparece
    await cell.click()
    await expect(cell).toHaveAttribute('aria-pressed', 'false')
    await expect(bar(page)).toHaveCount(0)
  })

  test('buscador exacto → resultado seleccionable', async ({ page }) => {
    // Un número libre de D001 ahora (otras specs apartan números al azar en paralelo).
    const tid = await demoTenantId()
    const [raffle] = await sql<{ id: string; start_from: number; total_tickets: number; digits: number }[]>`
      select id, start_from, total_tickets, digits from raffles where tenant_id = ${tid} and code = 'D001'`
    const [n] = await freeNumbers(raffle, 1)
    const label = String(n).padStart(raffle.digits, '0')
    await page.goto('/D001-lista')
    await hydrated(page.getByRole('button', { name: 'Buscar', exact: true }))
    await page.getByRole('textbox', { name: 'Buscar número' }).fill(label)
    await page.getByRole('button', { name: 'Buscar', exact: true }).click()
    const results = page.getByRole('list', { name: 'Resultados de búsqueda' })
    const hit = results.getByRole('button', { name: label, exact: true })
    await expect(hit).toBeVisible()
    await hit.click()
    await expect(hit).toHaveAttribute('aria-pressed', 'true')
    await expect(bar(page).getByText('1 BOLETO POR $59')).toBeVisible()
  })

  test('buscador "Contiene" devuelve varios resultados', async ({ page }) => {
    await page.goto('/D001-lista')
    await page.getByRole('radio', { name: 'Contiene' }).check()
    await hydrated(page.getByRole('button', { name: 'Buscar', exact: true }))
    await page.getByRole('textbox', { name: 'Buscar número' }).fill('4321')
    await page.getByRole('button', { name: 'Buscar', exact: true }).click()
    const results = page.getByRole('list', { name: 'Resultados de búsqueda' })
    await expect(results.getByRole('button').nth(1)).toBeVisible()
  })

  test('maquinita 5 → 5 BOLETOS POR $295', async ({ page }) => {
    await page.goto('/D001-lista')
    await page.getByRole('button', { name: 'MAQUINITA DE LA SUERTE' }).click()
    await page.getByRole('button', { name: '5', exact: true }).click()
    await page.getByRole('button', { name: 'GIRAR' }).click()
    await expect(bar(page).getByText('5 BOLETOS POR $295')).toBeVisible()
    await expect(bar(page).getByRole('button', { name: /^Quitar / })).toHaveCount(5)
  })

  test('APARTAR abre el modal de apartado', async ({ page }) => {
    await page.goto('/D001-lista')
    await grid(page).locator('button:not([disabled])').first().click()
    await bar(page).getByRole('button', { name: 'APARTAR' }).click()
    await expect(page.getByRole('dialog', { name: 'Apartar boletos' }).getByLabel('Teléfono')).toBeFocused()
  })

  test('un número seleccionado que se ocupa se quita de la selección', async ({ page }) => {
    await page.goto('/D001-lista')
    const cell = grid(page).getByRole('button', { name: '00003', exact: true })
    await expect(cell).toBeEnabled()
    await cell.click()
    await expect(bar(page).getByText('1 BOLETO POR $59')).toBeVisible()
    // El servidor ahora responde con el 00003 ocupado (bit 2, start_from 1).
    await page.route('**/api/raffles/*/bitmap*', async (route) => {
      const res = await route.fetch()
      const body = await res.json()
      const bytes = Uint8Array.from(atob(body.bitmap), (c) => c.charCodeAt(0))
      bytes[0] |= 1 << 2
      body.bitmap = btoa(String.fromCharCode(...bytes))
      await route.fulfill({ response: res, json: body })
    })
    // volver a la pestaña dispara una recarga del mapa de ocupados
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await expect(page.getByText('Algunos números ya no están disponibles')).toBeVisible()
    await expect(cell).toHaveAttribute('aria-disabled', 'true')
    await expect(bar(page)).toHaveCount(0)
  })

  test('429 del mapa de ocupados → aviso "reintentando", espera con backoff y se recupera', async ({ page }) => {
    await page.goto('/D001-lista')
    await expect(grid(page).getByRole('button', { name: '00001', exact: true })).toBeVisible()
    const times: number[] = []
    let limited = 1
    await page.route('**/api/raffles/*/bitmap*', async (route) => {
      times.push(Date.now())
      if (limited-- > 0) {
        await route.fulfill({ status: 429, json: { error: 'rate_limited', message: 'Demasiados intentos, espera un minuto.' } })
      } else {
        await route.fallback()
      }
    })
    const retrying = page.getByTestId('ticket-grid-retrying')
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await expect(retrying).toHaveText(/Actualizando… reintentando/)
    // Mientras espera, volver a la pestaña no vuelve a consultar (solo el reintento programado).
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await expect(retrying).toBeHidden({ timeout: 10_000 })
    expect(times.length).toBeGreaterThanOrEqual(2)
    // Primer reintento: 2.5–5 s (exponencial con jitter, base 5 s).
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(2_400)
    await expect(grid(page).getByRole('button', { name: '00001', exact: true })).toBeVisible()
  })
})

test.describe('cuadrícula a todo el ancho', () => {
  const SHOTS_DIR = path.join(__dirname, '..', '.superpowers', 'sdd', '2026-10-16-plan-4-ruleta-ganadores-superadmin')
  for (const { width, height, minCols } of [
    { width: 1280, height: 800, minCols: 10 },
    { width: 390, height: 844, minCols: 4 },
  ]) {
    test(`${width} px: ≥ ${minCols} columnas y ≥ 90 % del ancho`, async ({ page }) => {
      await page.setViewportSize({ width, height })
      await page.goto('/D001-lista')
      const firstRow = grid(page).getByRole('row').first()
      await expect(firstRow.getByRole('gridcell').first()).toBeVisible()
      expect(await firstRow.getByRole('gridcell').count()).toBeGreaterThanOrEqual(minCols)
      const box = await grid(page).boundingBox()
      expect(box!.width).toBeGreaterThanOrEqual(width * 0.9)
      // Sin desplazamiento horizontal de la página; el resto conserva 520 px.
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      const heading = await page.getByRole('heading', { level: 1, name: /Rifa demo/i }).boundingBox()
      expect(heading!.width).toBeLessThanOrEqual(520)
      if (process.env.SHOTS === '1') {
        await page.screenshot({ path: path.join(SHOTS_DIR, `task-0-lista-${width}.png`) })
        await grid(page).scrollIntoViewIfNeeded()
        await page.screenshot({ path: path.join(SHOTS_DIR, `task-0-cuadricula-${width}.png`) })
      }
    })
  }
})

// (La rifa de 100 000 boletos y su medición están en perf.spec.ts.)
// Rifa grande propia (no la demo D100K, que el usuario dejó inactiva y ya responde 404): cliente
