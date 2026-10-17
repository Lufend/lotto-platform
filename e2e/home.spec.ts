import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { createSiteTenant, sql } from './db'
import { deleteTestTenant } from './platform-helpers'
import { withTestIp } from './test-ip'

const SHOTS = process.env.SHOTS === '1'
const SHOTS_DIR = path.join(__dirname, '..', '.superpowers', 'sdd', '2026-10-16-plan-4-ruleta-ganadores-superadmin')

test.use(withTestIp('home'))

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
// verifica la regla CSS que oculta el splash sola: se inyecta un clon y se lleva su animación CSS al
// final (Web Animations), sin esperar los 3 s reales.
test('el splash se oculta solo por CSS a los 3 s (sin depender de JS)', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => {
    const d = document.createElement('div')
    d.id = 'splash-probe'
    d.className = 'splash fixed inset-0 z-50 bg-white'
    document.body.appendChild(d)
  })
  const probe = page.locator('#splash-probe')
  await expect(probe).toBeVisible()
  const st = await probe.evaluate((el) => {
    const [anim] = el.getAnimations()
    const timing = anim.effect!.getComputedTiming()
    const style = () => {
      const c = getComputedStyle(el)
      return { v: c.visibility, p: c.pointerEvents, o: c.opacity }
    }
    anim.pause()
    anim.currentTime = 2900 // aún dentro del retraso de 3 s: visible
    const before = style()
    anim.currentTime = Number(timing.endTime) // fin (3 s + 0.3 s) con fill forwards
    return { delay: timing.delay, before, after: style() }
  })
  expect(st.delay).toBe(3000)
  expect(st.before).toEqual({ v: 'visible', p: 'auto', o: '1' })
  expect(st.after).toEqual({ v: 'hidden', p: 'none', o: '0' })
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
 * Varias rifas activas en un cliente propio `e2e-<rand>` (no en demo, para no cambiar el inicio que ven las
 * demás specs): el inicio muestra una tarjeta por rifa, cada una con su portada y el botón "-VER BOLETOS-".
 * Limpieza: el cliente por id (cascada) en afterAll.
 */
test.describe('varias rifas activas', () => {
  test.describe.configure({ mode: 'serial' })
  let site: { id: string; slug: string; site: string } | null = null

  test.beforeAll(async () => {
    site = await createSiteTenant('Rifas Multi E2E')
    const tid = site.id
    await sql.begin(async (tx) => {
      for (const [code, title, days] of [['M001', 'Rifa principal', 30], ['DMULTI', 'Rifa multi', 20]] as const) {
        const [r] = await tx<{ id: string }[]>`
          insert into raffles (tenant_id, code, name, title, total_tickets, digits, start_from, draw_date, is_active, is_ready_for_sale)
          values (${tid}, ${code}, ${title}, ${title}, 100, 3, 1, now() + make_interval(days => ${days}), true, true)
          returning id`
        await tx`insert into raffle_price_packages (tenant_id, raffle_id, qty, total) values (${tid}, ${r.id}, 1, 59)`
        if (code === 'DMULTI') {
          await tx`insert into covers (tenant_id, image_url, raffle_id, sort_order)
            values (${tid}, ${`${site!.site}/file.svg`}, ${r.id}, 1)`
        }
      }
    })
  })

  test.afterAll(async () => {
    if (site) await deleteTestTenant(site.id)
  })

  test('el inicio muestra una tarjeta por rifa con su portada y botones', async ({ page }) => {
    for (const size of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
      await page.setViewportSize(size)
      await page.goto(`${site!.site}/`)
      const cards = page.getByRole('region', { name: 'Rifas activas' }).getByRole('article')
      await expect(cards).toHaveCount(2)
      const multi = cards.filter({ has: page.getByRole('heading', { name: 'Rifa multi', exact: true }) })
      await expect(multi).toHaveCount(1)
      await expect(multi.getByRole('link', { name: '-VER BOLETOS-', exact: true })).toHaveAttribute('href', '/DMULTI-lista')
      await expect(multi.getByRole('link', { name: 'VER BOLETOS', exact: true })).toHaveAttribute('href', '/DMULTI-lista')
      await expect(multi.getByRole('link', { name: 'SUBE TU PAGO' })).toHaveAttribute('href', '/DMULTI-verificador')
      const main = cards.filter({ has: page.getByRole('heading', { name: 'Rifa principal', exact: true }) })
      await expect(main.getByRole('link', { name: 'VER BOLETOS', exact: true })).toHaveAttribute('href', '/M001-lista')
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

/**
 * Una sola rifa abierta y solo rifas cerradas, en clientes propios `e2e-<rand>` (no en demo). Con una rifa: la
 * portada sin rifa lleva "-VER BOLETOS-" a esa rifa y el encabezado "SUBE TU PAGO". Solo cerradas: ninguna
 * portada lleva a la rifa cerrada y el encabezado, como el inicio, no ofrece "SUBE TU PAGO".
 * Limpieza: los clientes por id (cascada) en afterAll.
 */
test.describe('inicio con una rifa abierta / solo cerradas', () => {
  test.describe.configure({ mode: 'serial' })
  let single: { id: string; slug: string; site: string } | null = null
  let closed: { id: string; slug: string; site: string } | null = null

  async function raffleWithCover(site: { id: string; site: string }, code: string, days: number, linkCover: boolean) {
    await sql.begin(async (tx) => {
      const [r] = await tx<{ id: string }[]>`
        insert into raffles (tenant_id, code, name, title, total_tickets, digits, start_from, date_mode, draw_date, is_active, is_ready_for_sale)
        values (${site.id}, ${code}, ${code}, ${`Rifa ${code}`}, 100, 3, 1, 'DATE', now() + make_interval(days => ${days}), true, true)
        returning id`
      await tx`insert into raffle_price_packages (tenant_id, raffle_id, qty, total) values (${site.id}, ${r.id}, 1, 59)`
      // Una portada sin rifa y, si se pide, otra ligada a esta rifa.
      await tx`insert into covers (tenant_id, image_url, raffle_id, sort_order) values (${site.id}, ${`${site.site}/file.svg`}, null, 1)`
      if (linkCover) {
        await tx`insert into covers (tenant_id, image_url, raffle_id, sort_order) values (${site.id}, ${`${site.site}/file.svg`}, ${r.id}, 2)`
      }
    })
  }

  test.beforeAll(async () => {
    single = await createSiteTenant('Rifas Una E2E')
    await raffleWithCover(single, 'S001', 30, false)
    closed = await createSiteTenant('Rifas Cerradas E2E')
    await raffleWithCover(closed, 'C001', -2, true)
  })

  test.afterAll(async () => {
    if (single) await deleteTestTenant(single.id)
    if (closed) await deleteTestTenant(closed.id)
  })

  test('una sola rifa: "-VER BOLETOS-" de la portada, VER DISPONIBLES y SUBE TU PAGO llevan a esa rifa', async ({ page }) => {
    await page.goto(`${single!.site}/`)
    await expect(page.getByRole('link', { name: '-VER BOLETOS-', exact: true })).toHaveAttribute('href', '/S001-lista')
    await expect(page.getByRole('link', { name: 'VER DISPONIBLES' })).toHaveAttribute('href', '/S001-lista')
    await expect(page.getByRole('banner').getByRole('link', { name: 'SUBE TU PAGO' })).toHaveAttribute('href', '/S001-verificador')
    await expect(page.getByRole('region', { name: 'Rifas activas' })).toHaveCount(0)
  })

  test('solo rifas cerradas: portadas sin botón a la rifa cerrada; ni el inicio ni el encabezado ofrecen SUBE TU PAGO', async ({ page }) => {
    await page.goto(`${closed!.site}/`)
    await expect(page.getByText('Pronto tendremos nuevas rifas')).toBeVisible()
    await expect(page.getByRole('img', { name: 'Portada 1' })).toBeVisible()
    await expect(page.getByRole('link', { name: '-VER BOLETOS-' })).toHaveCount(0)
    await expect(page.locator('a[href="/C001-lista"]')).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'SUBE TU PAGO' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'MÉTODOS DE PAGO' })).toBeVisible()
  })
})
