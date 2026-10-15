import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import postgres from 'postgres'
import { storageStatePath } from './admin-helpers'
import { lockResource, unlockResource } from './phone-lock'

// Configuración del cliente demo. Si una prueba falla a medias, `finally` restaura por el panel
// (Server Action → updateTag invalida la caché pública); solo si eso falla se restaura por SQL y se
// hace un guardado trivial de la sección para invalidar la caché. El color se serializa con smoke.spec (candado
// 'demo-theme'). Capturas 1280x800 solo con SHOTS=1.
const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1 })
const SHOTS = process.env.SHOTS === '1'
const SHOTS_DIR = path.join(__dirname, '..', '.superpowers', 'sdd', '2026-10-15-plan-3-panel')
const ORIGINAL_COLOR = '#CB3C35'

test.describe.configure({ mode: 'serial' })
test.use({ storageState: storageStatePath('admin') })

let tenantId = ''
let original: { brand_color: string | null; invert_color: boolean; settings: unknown; templates: unknown }

test.beforeAll(async () => {
  const [t] = await sql`select id, brand_color, invert_color, settings, templates from tenants where slug = 'demo'`
  tenantId = t.id
  original = { brand_color: t.brand_color, invert_color: t.invert_color, settings: t.settings, templates: t.templates }
})
test.afterAll(async () => {
  await sql.end()
})

const brandVar = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--brand').trim())

/** Guarda y espera la respuesta de la Server Action (un toast anterior puede seguir visible). */
async function save(page: Page) {
  const done = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.request().headers()['next-action'] !== undefined,
    { timeout: 20_000 },
  )
  await page.getByRole('button', { name: 'Guardar' }).click()
  expect((await done).ok()).toBe(true)
  await expect(page.getByText('Cambios guardados').first()).toBeVisible({ timeout: 20_000 })
}

/**
 * Restauración tras un fallo: primero por la UI (`viaUi`); si falla, SQL (`viaSql`) y luego un
 * guardado sin cambios de la sección `path` (el formulario carga lo restaurado) para invalidar.
 */
async function restore(page: Page, path: string, viaUi: () => Promise<void>, viaSql: () => Promise<void>) {
  try {
    await viaUi()
    return
  } catch (err) {
    console.warn(`[admin-settings] restauración por UI falló en ${path}; se usa SQL`, (err as Error).message)
  }
  await viaSql()
  try {
    await page.goto(path)
    await save(page)
  } catch (err) {
    console.warn(`[admin-settings] no se pudo invalidar la caché tras SQL en ${path}`, (err as Error).message)
  }
}

test('marca: color con vista previa y advertencia de contraste; el sitio público usa el nuevo color', async ({ page }) => {
  await lockResource('demo-theme')
  let restored = false
  try {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/admin/configuracion/marca')
    await expect(page.getByRole('heading', { name: 'Configuración', level: 1 })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Marca' })).toHaveAttribute('aria-current', 'page')
    const hex = page.getByLabel('Color (hex)')
    await expect(hex).toHaveValue(ORIGINAL_COLOR)

    await hex.fill('red')
    await expect(page.getByText(/Color: escribe un hex de 6 dígitos/)).toBeVisible()
    await hex.fill('#F5D000')
    await expect(page.getByText("El color es muy claro para texto sobre blanco; activa 'Texto oscuro'.")).toBeVisible()
    await page.getByLabel('Texto oscuro').check()
    await expect(page.getByText(/El color es muy claro/)).toHaveCount(0)
    await page.getByLabel('Texto oscuro').uncheck()

    await hex.fill('#1D4ED8')
    await expect(page.getByText(/El color es muy claro/)).toHaveCount(0)
    await expect(page.getByTestId('header-preview')).toHaveAttribute('style', /--brand:\s*#1D4ED8/)
    if (SHOTS) {
      await page.getByTestId('header-preview').scrollIntoViewIfNeeded()
      await page.screenshot({ path: path.join(SHOTS_DIR, 'task-10-marca.png') })
    }
    await save(page)
    const [row] = await sql`select brand_color from tenants where id = ${tenantId}`
    expect(row.brand_color).toBe('#1D4ED8')

    // Invalidación inmediata (updateTag): la siguiente visita ya trae el color nuevo.
    await page.goto('/')
    expect(await brandVar(page)).toBe('#1D4ED8')

    await page.goto('/admin/configuracion/marca')
    await page.getByLabel('Color (hex)').fill(ORIGINAL_COLOR)
    await save(page)
    restored = true
    await page.goto('/')
    expect(await brandVar(page)).toBe(ORIGINAL_COLOR)
  } finally {
    if (!restored) {
      await restore(
        page,
        '/admin/configuracion/marca',
        async () => {
          await page.goto('/admin/configuracion/marca')
          await page.getByLabel('Color (hex)').fill(original.brand_color ?? ORIGINAL_COLOR)
          await page.getByLabel('Texto oscuro').setChecked(original.invert_color)
          await save(page)
        },
        async () => {
          await sql`update tenants set brand_color = ${original.brand_color ?? ORIGINAL_COLOR}, invert_color = ${original.invert_color}
                    where id = ${tenantId}`
        },
      )
    }
    unlockResource('demo-theme')
  }
})

test('mensajes: palabras clave, vista previa en vivo, guardar y restablecer', async ({ page }) => {
  try {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/admin/configuracion/mensajes')
    const tpl = page.locator('#reservation')
    const preview = page.getByRole('region', { name: 'Vista previa: Mensaje de apartado' })
    await expect(tpl).toBeVisible()

    const text = 'Hola COMPLETENAME, apartaste en RAFFLE:ENTERRESERVEDENTERPaga aquí: '
    // Reintenta si el llenado ocurrió antes de la hidratación (React restaura el valor controlado).
    await expect(async () => {
      await tpl.fill(text)
      await expect(tpl).toHaveValue(text, { timeout: 1000 })
      await expect(preview).toContainText('Hola Juan Pérez López, apartaste en', { timeout: 1000 })
    }).toPass({ timeout: 15_000 })
    await expect(preview).toContainText('2 BOLETOS APARTADOS')
    await expect(preview).toContainText('reemplazado por')
    // El chip inserta la palabra clave en el cursor (al final).
    await tpl.focus()
    await page.keyboard.press('ControlOrMeta+End')
    await page.getByRole('button', { name: /^Insertar PAYMENTS/ }).click()
    await expect(tpl).toHaveValue('Hola COMPLETENAME, apartaste en RAFFLE:ENTERRESERVEDENTERPaga aquí: PAYMENTS')
    await expect(preview).toContainText(/Paga aquí: https?:\/\/[^\s]+\/pagos/)
    await expect(page.locator('#reservation-count')).toHaveText('76 / 2,000')
    await expect(page.getByRole('region', { name: 'Vista previa: Mensaje de pago confirmado' })).toContainText('Confirmamos tu pago')
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS_DIR, 'task-10-mensajes.png'), fullPage: false })

    await save(page)
    const [row] = await sql`select templates from tenants where id = ${tenantId}`
    expect(row.templates.reservation).toBe('Hola COMPLETENAME, apartaste en RAFFLE:ENTERRESERVEDENTERPaga aquí: PAYMENTS')
    // La de pago confirmado quedó en la predeterminada: no se guarda.
    expect(row.templates.payment_confirmed).toBeUndefined()

    await page.getByRole('button', { name: 'Restablecer a la plantilla predeterminada' }).first().click()
    await expect(preview).toContainText('Hola, aparté boletos de')
    await save(page)
    const [after] = await sql`select templates from tenants where id = ${tenantId}`
    expect(after.templates.reservation).toBeUndefined()
  } finally {
    const [cur] = await sql`select templates from tenants where id = ${tenantId}`
    if (JSON.stringify(cur.templates) !== JSON.stringify(original.templates)) {
      const orig = original.templates as Record<string, string>
      await restore(
        page,
        '/admin/configuracion/mensajes',
        async () => {
          await page.goto('/admin/configuracion/mensajes')
          const buttons = page.getByRole('button', { name: 'Restablecer a la plantilla predeterminada' })
          await buttons.nth(0).click()
          await buttons.nth(1).click()
          if (orig.reservation) await page.locator('#reservation').fill(orig.reservation)
          if (orig.payment_confirmed) await page.locator('#payment_confirmed').fill(orig.payment_confirmed)
          await save(page)
          const [after] = await sql`select templates from tenants where id = ${tenantId}`
          expect(after.templates).toEqual(original.templates)
        },
        async () => {
          await sql`update tenants set templates = ${sql.json(original.templates as never)} where id = ${tenantId}`
        },
      )
    }
  }
})

test('opciones: desactivar la insignia de verificado la quita del sitio; se restaura', async ({ page }) => {
  let restored = false
  try {
    await page.goto('/')
    await expect(page.getByRole('img', { name: 'Cuenta verificada' })).toBeVisible()

    await page.goto('/admin/configuracion')
    await expect(page.getByRole('link', { name: 'Opciones' })).toHaveAttribute('aria-current', 'page')
    const badge = page.getByLabel('Mostrar insignia de verificado')
    await expect(badge).toBeChecked()
    await expect(page.getByLabel('Fecha de apartado en el mensaje')).toBeVisible()
    await expect(page.getByText('Norte: (899) 757 0034')).toBeVisible()
    await expect(page.getByText('Centro: (55) 12 34 56 78')).toBeVisible()
    await badge.uncheck()
    await save(page)
    const [row] = await sql`select settings from tenants where id = ${tenantId}`
    expect(row.settings.show_verified_badge).toBe(false)

    await page.goto('/')
    await expect(page.getByRole('img', { name: 'Cuenta verificada' })).toHaveCount(0)

    await page.goto('/admin/configuracion')
    await page.getByLabel('Mostrar insignia de verificado').check()
    await save(page)
    restored = true
    await page.goto('/')
    await expect(page.getByRole('img', { name: 'Cuenta verificada' })).toBeVisible()
  } finally {
    if (!restored) {
      await restore(
        page,
        '/admin/configuracion',
        async () => {
          await page.goto('/admin/configuracion')
          await page.getByLabel('Mostrar insignia de verificado').setChecked(
            (original.settings as { show_verified_badge?: boolean } | null)?.show_verified_badge !== false,
          )
          await save(page)
        },
        async () => {
          await sql`update tenants set settings = ${sql.json(original.settings as never)} where id = ${tenantId}`
        },
      )
    }
  }
})
