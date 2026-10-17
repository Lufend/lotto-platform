import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { hydrated, storageStatePath } from './admin-helpers'
import { demoTenantId, freeNumbers, sql } from './db'
import { lockTestPhone, unlockTestPhone } from './phone-lock'
import { withTestIp } from './test-ip'

/*
 * Pase de accesibilidad con axe-core: sitio público (inicio, lista, apartado con pago y carga, pagos,
 * verificador) y panel (todas las secciones). Criterio: 0 violaciones serias o críticas. No se desactiva
 * ninguna regla. También: objetivos táctiles de la barra de selección ≥ 44 px y foco tras cerrar el modal
 * de apartado.
 *
 * Teléfono exclusivo de esta spec; la limpieza borra solo lo de este teléfono en el cliente demo.
 */
const PHONE = '8990003131'
test.describe.configure({ mode: 'serial' })
test.use(withTestIp('a11y'))

let tenantId = ''
let raffle: { id: string; start_from: number; total_tickets: number; digits: number }
let state = 'TAMAULIPAS'

async function cleanup() {
  const ids = (await sql`select id::text from contacts where tenant_id = ${tenantId} and phone = ${PHONE}`).map((c) => c.id as string)
  if (ids.length) {
    await sql`delete from payment_proofs where tenant_id = ${tenantId} and contact_id = any(${ids})`
    await sql`delete from tickets where tenant_id = ${tenantId} and contact_id = any(${ids})`
    await sql`delete from reservations where tenant_id = ${tenantId} and contact_id = any(${ids})`
    await sql`delete from contacts where tenant_id = ${tenantId} and id = any(${ids})`
  }
  await sql`delete from rate_limits where key = ${`reserve:phone:${tenantId}:${PHONE}`}`
}

test.beforeAll(async () => {
  test.setTimeout(180_000)
  await lockTestPhone(PHONE)
  tenantId = await demoTenantId()
  const [t] = await sql`select allowed_states from tenants where id = ${tenantId}`
  if (t.allowed_states?.length) state = t.allowed_states[0]
  const [r] = await sql`select id, start_from, total_tickets, digits from raffles where tenant_id = ${tenantId} and code = 'D001'`
  raffle = r as typeof raffle
  await cleanup()
})

test.afterAll(async () => {
  await cleanup()
  unlockTestPhone(PHONE)
})

/** Corre axe (todas las reglas) sobre la página o `include` y falla con la lista de violaciones serias/críticas. */
async function expectNoSerious(page: Page, label: string, include?: string) {
  // Sin transiciones a medias (p. ej. la entrada con fundido de un diálogo): axe mediría colores intermedios.
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity),
  )
  let builder = new AxeBuilder({ page })
  if (include) builder = builder.include(include)
  const { violations } = await builder.analyze()
  const serious = violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id} (${v.impact}): ${v.help}\n${v.nodes.slice(0, 5).map((n) => `    ${n.target.join(' ')} — ${n.failureSummary?.split('\n').slice(1).join(' ').trim() ?? ''}`).join('\n')}`)
  // Suave: una corrida lista las violaciones de todas las páginas.
  expect.soft(serious, `${label}:\n${serious.join('\n')}`).toEqual([])
}

const pad = (n: number) => String(n).padStart(raffle.digits, '0')
const bar = (page: Page) => page.getByRole('region', { name: 'Tu selección' })
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Apartar boletos' })

async function select(page: Page, n: number) {
  await hydrated(page.getByRole('button', { name: 'Buscar', exact: true }))
  await page.getByRole('textbox', { name: 'Buscar número' }).fill(pad(n))
  await page.getByRole('button', { name: 'Buscar', exact: true }).click()
  const hit = page.getByRole('list', { name: 'Resultados de búsqueda' }).getByRole('button', { name: pad(n), exact: true })
  await hit.click()
  await expect(hit).toHaveAttribute('aria-pressed', 'true')
}

test.describe('sitio público', () => {
  test('inicio, pagos y lista sin violaciones serias', async ({ page }) => {
    for (const path of ['/', '/pagos', '/D001-lista']) {
      await page.goto(path)
      await page.waitForLoadState('networkidle')
      await expectNoSerious(page, path)
    }
  })

  test('barra de selección: objetivos táctiles ≥ 44 px; el foco vuelve a APARTAR al cerrar el modal', async ({ page }) => {
    const [a, b] = await freeNumbers(raffle, 2)
    await page.goto('/D001-lista')
    await select(page, a)
    await select(page, b)
    await expectNoSerious(page, 'lista con selección')
    const buttons = bar(page).getByRole('button')
    await expect(buttons).toHaveCount(3)
    for (const btn of await buttons.all()) {
      const box = await btn.boundingBox()
      expect(box, await btn.getAttribute('aria-label') ?? 'APARTAR').not.toBeNull()
      expect(box!.width).toBeGreaterThanOrEqual(44)
      expect(box!.height).toBeGreaterThanOrEqual(44)
    }

    // Abrir con el teclado y cerrar con Escape → el foco vuelve al botón que lo abrió.
    const trigger = bar(page).getByRole('button', { name: 'APARTAR' })
    await trigger.focus()
    await page.keyboard.press('Enter')
    await expect(dialog(page).getByLabel('Teléfono')).toBeFocused()
    await expectNoSerious(page, 'modal de apartado', 'dialog')
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)
    await expect(trigger).toBeFocused()

    // Con el botón Cerrar también.
    await trigger.click()
    await dialog(page).getByRole('button', { name: 'Cerrar' }).click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(trigger).toBeFocused()
  })

  test('apartar → pagar y subir (modal) → verificador con cargador, sin violaciones serias', async ({ page }) => {
    test.setTimeout(90_000)
    const [n] = await freeNumbers(raffle, 1)
    await page.goto('/D001-lista')
    await select(page, n)
    await bar(page).getByRole('button', { name: 'APARTAR' }).click()
    const d = dialog(page)
    await d.getByLabel('Teléfono').fill(PHONE)
    await d.getByLabel('Nombre').fill('Prueba')
    await d.getByLabel('Apellido').fill('Accesible')
    await d.getByLabel('Estado').selectOption(state)
    await d.getByRole('button', { name: 'APARTAR' }).click()
    await expect(d.getByRole('region', { name: 'Paga y sube tu comprobante' })).toBeVisible()
    await expectNoSerious(page, 'pagar y subir', 'dialog')

    // Tras apartar, la barra de selección desaparece: el foco va al buscador de números (no se pierde en <body>).
    await d.getByRole('button', { name: 'Cerrar' }).first().click()
    await expect(d).toHaveCount(0)
    await expect(page.getByRole('textbox', { name: 'Buscar número' })).toBeFocused()

    await page.goto('/D001-verificador')
    await expectNoSerious(page, 'verificador')
    await hydrated(page.getByRole('button', { name: 'BUSCAR' }))
    await page.getByLabel('Teléfono o número de boleto').fill(PHONE)
    await page.getByRole('button', { name: 'BUSCAR' }).click()
    await expect(page.getByRole('region', { name: 'Subir comprobante de pago' })).toBeVisible()
    await expectNoSerious(page, 'verificador con resultados')
  })
})

test.describe('panel', () => {
  test.use({ storageState: storageStatePath('admin') })

  test('secciones del panel sin violaciones serias', async ({ page }) => {
    test.setTimeout(180_000)
    const pages = [
      '/admin',
      '/admin/rifas',
      `/admin/rifas/${raffle.id}`,
      '/admin/boletos?rifa=D001',
      '/admin/comprobantes',
      '/admin/participantes',
      '/admin/ruleta',
      '/admin/configuracion',
      '/admin/configuracion/marca',
      '/admin/configuracion/contenido',
      '/admin/configuracion/portadas',
      '/admin/configuracion/cuentas',
      '/admin/configuracion/vendedores',
      '/admin/configuracion/usuarios',
    ]
    for (const path of pages) {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await page.waitForLoadState('networkidle')
      await expectNoSerious(page, path)
    }
  })

  test('diálogos del panel sin violaciones serias', async ({ page }) => {
    await page.goto('/admin/boletos?rifa=D001')
    await hydrated(page.getByRole('button', { name: 'Importar CSV' }))
    for (const name of ['Apartado manual', 'Importar CSV']) {
      await page.getByRole('button', { name }).click()
      const dlg = page.getByRole('dialog', { name })
      await expect(dlg).toBeVisible()
      await expect(dlg).toHaveAttribute('data-state', 'open')
      await expectNoSerious(page, `diálogo ${name}`, '[role="dialog"]')
      await page.keyboard.press('Escape')
      await expect(dlg).toHaveCount(0)
    }
  })
})
