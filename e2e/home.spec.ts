import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { config } from 'dotenv'
import postgres from 'postgres'

config({ path: '.env.test', quiet: true })

const SHOTS = process.env.SHOTS === '1'
const SHOTS_DIR = path.join(__dirname, '..', '.superpowers', 'sdd', '2026-10-16-plan-4-ruleta-ganadores-superadmin')
const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1 })

test.afterAll(async () => {
  await sql.end()
})

// Otras specs (o el usuario) pueden tener una segunda rifa activa en demo: entonces el inicio muestra
// tarjetas ("VER BOLETOS") en lugar de los botones de una sola rifa ("VER DISPONIBLES").
const listCta = (page: Page) => page.getByRole('link', { name: /^(VER DISPONIBLES|VER BOLETOS)$/ })

test('home del cliente demo: estructura pública', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('link', { name: 'MÉTODOS DE PAGO' })).toHaveAttribute('href', '/pagos')
  await expect(listCta(page).first()).toHaveAttribute('href', /-lista$/)
  await expect(page.getByRole('link', { name: 'SUBE TU PAGO' }).first()).toHaveAttribute('href', /-verificador$/)
  await expect(page.getByText('ÉSTOS SORTEOS SON SEGUROS')).toBeVisible()
  await expect(page.getByRole('link', { name: /WhatsApp/ })).toHaveAttribute(
    'href',
    /api\.whatsapp\.com\/send\?phone=521899000000\d/,
  )
  await expect(page.getByRole('link', { name: 'Aviso de privacidad' })).toHaveAttribute('href', '/aviso-privacidad')
  await expect(page.getByText('CONTÁCTANOS')).toBeVisible()
})

// Sin JS React no revela los límites de Suspense (limitación del streaming de Next), así que se
// verifica la regla CSS que oculta el splash sola: se inyecta un clon y se espera a que termine.
test('el splash se oculta solo por CSS a los 3 s (sin depender de JS)', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => {
    const d = document.createElement('div')
    d.id = 'splash-probe'
    d.className = 'splash fixed inset-0 z-50 bg-white'
    document.body.appendChild(d)
  })
  await expect(page.locator('#splash-probe')).toBeVisible()
  await page.waitForTimeout(3600)
  const st = await page.locator('#splash-probe').evaluate((el) => {
    const c = getComputedStyle(el)
    return { v: c.visibility, p: c.pointerEvents, o: c.opacity }
  })
  expect(st).toEqual({ v: 'hidden', p: 'none', o: '0' })
})

test('tema claro aunque el dispositivo esté en modo oscuro', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/')
  const bg = (sel: string) => page.locator(sel).first().evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(await bg('body')).toBe('rgb(255, 255, 255)')
  const header = await bg('header')
  expect(header).not.toBe('rgb(31, 31, 31)')
  expect(header).toBe('rgb(255, 255, 255)')
  expect(await bg('footer')).not.toBe('rgb(31, 31, 31)')
  // El texto del encabezado usa el color de marca (contrasta con blanco) y no es blanco.
  const link = await page.getByRole('link', { name: 'MÉTODOS DE PAGO' }).evaluate((el) => getComputedStyle(el).color)
  expect(link).not.toBe('rgb(255, 255, 255)')
})

/**
 * Segunda rifa activa (fixture del cliente demo, borrada por id): el inicio muestra una tarjeta por
 * rifa, cada una con su portada y el botón "-VER BOLETOS-". Sorteo antes que D001 para que la rifa
 * "actual" (encabezado, otras specs) siga siendo D001.
 */
test.describe('varias rifas activas', () => {
  test.describe.configure({ mode: 'serial' })
  let raffleId: string | null = null
  let coverId: string | null = null

  test.beforeAll(async () => {
    const [tenant] = await sql`select id from tenants where slug = 'demo'`
    await sql`delete from raffles where tenant_id = ${tenant.id} and code = 'DMULTI'`
    const [r] = await sql`
      insert into raffles (tenant_id, code, name, title, total_tickets, digits, start_from, draw_date, is_active, is_ready_for_sale)
      values (${tenant.id}, 'DMULTI', 'Rifa multi', 'Rifa multi', 100, 3, 1, now() + interval '20 days', true, true)
      returning id`
    raffleId = r.id
    await sql`insert into raffle_price_packages (tenant_id, raffle_id, qty, total) values (${tenant.id}, ${r.id}, 1, 59)`
    const [c] = await sql`
      insert into covers (tenant_id, image_url, raffle_id, sort_order)
      values (${tenant.id}, 'http://demo.localhost:3000/file.svg', ${r.id}, 999)
      returning id`
    coverId = c.id
  })

  test.afterAll(async () => {
    if (coverId) await sql`delete from covers where id = ${coverId}`
    if (raffleId) await sql`delete from raffles where id = ${raffleId}`
  })

  test('el inicio muestra una tarjeta por rifa con su portada y botones', async ({ page }) => {
    for (const size of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
      await page.setViewportSize(size)
      await page.goto('/')
      const cards = page.getByRole('region', { name: 'Rifas activas' }).getByRole('article')
      const multi = cards.filter({ has: page.getByRole('heading', { name: 'Rifa multi', exact: true }) })
      await expect(multi).toHaveCount(1)
      expect(await cards.count()).toBeGreaterThanOrEqual(2)
      await expect(multi.getByRole('link', { name: '-VER BOLETOS-', exact: true })).toHaveAttribute('href', '/DMULTI-lista')
      await expect(multi.getByRole('link', { name: 'VER BOLETOS', exact: true })).toHaveAttribute('href', '/DMULTI-lista')
      await expect(multi.getByRole('link', { name: 'SUBE TU PAGO' })).toHaveAttribute('href', '/DMULTI-verificador')
      const demo = cards.filter({ has: page.getByRole('heading', { name: 'Rifa demo', exact: true }) })
      await expect(demo.getByRole('link', { name: 'VER BOLETOS', exact: true })).toHaveAttribute('href', '/D001-lista')
      await expect(page.getByRole('link', { name: 'VER DISPONIBLES' })).toHaveCount(0)
      // Lado a lado en escritorio, apiladas en celular.
      const [a, b] = [await cards.nth(0).boundingBox(), await cards.nth(1).boundingBox()]
      if (size.width >= 768) expect(Math.abs(a!.y - b!.y)).toBeLessThan(2)
      else expect(b!.y).toBeGreaterThan(a!.y + a!.height - 1)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS_DIR, `task-0-inicio-${size.width}.png`), fullPage: true })
    }
  })
})
