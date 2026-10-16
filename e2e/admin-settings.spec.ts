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
let original: { brand_color: string | null; invert_color: boolean }

test.beforeAll(async () => {
  const [t] = await sql`select id, brand_color, invert_color from tenants where slug = 'demo'`
  tenantId = t.id
  original = { brand_color: t.brand_color, invert_color: t.invert_color }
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

test('sin sección Mensajes: no hay pestaña y la ruta ya no existe', async ({ page }) => {
  await page.goto('/admin/configuracion')
  const nav = page.getByRole('navigation', { name: 'Secciones de configuración' })
  await expect(nav.getByRole('link', { name: 'Opciones' })).toBeVisible()
  await expect(nav.getByRole('link', { name: 'Mensajes' })).toHaveCount(0)
  const res = await page.goto('/admin/configuracion/mensajes')
  expect(res?.status()).toBe(404)
})

test('opciones: desactivar la insignia de verificado la quita del sitio; se restaura', async ({ page }) => {
  // public-winners.spec guarda la misma sección (Ruleta pública): el guardado reemplaza el objeto completo.
  test.setTimeout(240_000)
  await lockResource('demo-options', 200_000)
  // Instantánea tras el candado y solo de la clave que esta prueba cambia (sin clave = se muestra la insignia).
  const [snap] = await sql`select settings ? 'show_verified_badge' as has, settings->'show_verified_badge' as v from tenants where id = ${tenantId}`
  const originalBadge: { has: boolean; v: unknown } = { has: snap.has === true, v: snap.v }
  let restored = false
  try {
    await page.goto('/')
    await expect(page.getByRole('img', { name: 'Cuenta verificada' })).toBeVisible()

    await page.goto('/admin/configuracion')
    await expect(page.getByRole('link', { name: 'Opciones' })).toHaveAttribute('aria-current', 'page')
    const badge = page.getByLabel('Mostrar insignia de verificado')
    await expect(badge).toBeChecked()
    await expect(page.getByLabel('Zona horaria para mostrar fechas')).toBeVisible()
    await expect(page.getByLabel('Incluir boletos anteriores sin pagar')).toHaveCount(0)
    await expect(page.getByLabel('Mostrar folio')).toBeVisible()
    await expect(page.getByText('Norte: (899) 757 0034')).toBeVisible()
    await expect(page.getByText('Centro: (55) 12 34 56 78')).toBeVisible()
    // after_reserve ya no se edita (sin WhatsApp de apartado), pero se conserva al guardar.
    await expect(page.getByText('Después de apartar', { exact: true })).toHaveCount(0)
    await expect(page.locator('input[name="after_reserve"]')).toHaveCount(0)
    const [before] = await sql`select settings->'after_reserve' as v from tenants where id = ${tenantId}`
    await badge.uncheck()
    await save(page)
    const [row] = await sql`select settings, settings->'after_reserve' as v from tenants where id = ${tenantId}`
    expect(row.settings.show_verified_badge).toBe(false)
    expect(row.v).toEqual(before.v ?? 'whatsapp')

    await page.goto('/')
    await expect(page.getByRole('img', { name: 'Cuenta verificada' })).toHaveCount(0)

    await page.goto('/admin/configuracion')
    await page.getByLabel('Mostrar insignia de verificado').check()
    await save(page)
    restored = true
    await page.goto('/')
    await expect(page.getByRole('img', { name: 'Cuenta verificada' })).toBeVisible()
  } finally {
    try {
      if (!restored) {
        await restore(
          page,
          '/admin/configuracion',
          async () => {
            await page.goto('/admin/configuracion')
            await page.getByLabel('Mostrar insignia de verificado').setChecked(originalBadge.v !== false)
            await save(page)
          },
          async () => {
            // Solo la clave `show_verified_badge` (nunca el objeto completo).
            if (originalBadge.has) {
              await sql`
                update tenants set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{show_verified_badge}', ${sql.json(originalBadge.v as never)})
                where id = ${tenantId}`
            } else {
              await sql`update tenants set settings = settings - 'show_verified_badge' where id = ${tenantId}`
            }
          },
        )
      }
    } finally {
      unlockResource('demo-options')
    }
  }
})
