import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { test, expect, type Page } from '@playwright/test'
import postgres from 'postgres'
import { config } from 'dotenv'

config({ path: '.env.test', quiet: true })

const grid = (page: Page) => page.getByRole('grid', { name: 'Boletos' })
const bar = (page: Page) => page.getByRole('region', { name: 'Tu selección' })

test.describe('lista D001', () => {
  test('10 recargas normales desde una IP → el mapa de ocupados responde 200 cada vez (read:ip)', async ({ browser }) => {
    const ip = `10.66.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`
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

  test('buscador exacto 12345 → resultado seleccionable', async ({ page }) => {
    await page.goto('/D001-lista')
    await page.getByRole('textbox', { name: 'Buscar número' }).fill('12345')
    await page.getByRole('button', { name: 'Buscar', exact: true }).click()
    const results = page.getByRole('list', { name: 'Resultados de búsqueda' })
    const hit = results.getByRole('button', { name: '12345', exact: true })
    await expect(hit).toBeVisible()
    await hit.click()
    await expect(hit).toHaveAttribute('aria-pressed', 'true')
    await expect(bar(page).getByText('1 BOLETO POR $59')).toBeVisible()
  })

  test('buscador "Contiene" devuelve varios resultados', async ({ page }) => {
    await page.goto('/D001-lista')
    await page.getByRole('radio', { name: 'Contiene' }).check()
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

// Rifa grande propia (no la demo D100K, que el usuario dejó inactiva y ya responde 404): cliente
// `e2e100k-<rand>` (host `<slug>.localhost`) con una rifa de 100 000 boletos, 6 dígitos, a la venta, con
// 20 000 pagados (n*5, como el seed de D100K). Limpieza: el cliente por id (cascada) en afterAll.
test.describe('lista 100K (rifa propia)', () => {
  test.describe.configure({ mode: 'serial' })
  const RAND = randomBytes(3).toString('hex')
  const SITE = `http://e2e100k-${RAND}.localhost:3000`
  const CODE = 'R100K'
  let tenantId: string | null = null

  async function withSql<T>(fn: (sql: postgres.Sql) => Promise<T>): Promise<T> {
    const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} })
    try {
      return await fn(sql)
    } finally {
      await sql.end()
    }
  }

  test.beforeAll(async () => {
    tenantId = await withSql((sql) =>
      sql.begin(async (tx) => {
        const [t] = await tx<{ id: string }[]>`insert into tenants(slug, name) values (${`e2e100k-${RAND}`}, 'Rifas 100K E2E') returning id`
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
      }),
    )
  })

  test.afterAll(async () => {
    if (tenantId) await withSql((sql) => sql`delete from tenants where id = ${tenantId}`)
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
