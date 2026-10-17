import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { clearProxyCache, hydrated, storageStatePath } from './admin-helpers'
import { demoTenantId, sql } from './db'
import { lockResource, unlockResource } from './phone-lock'
import { withTestIp } from './test-ip'

// Configuración del cliente demo. Si una prueba falla a medias, `finally` restaura por el panel
// (Server Action → updateTag invalida la caché pública); solo si eso falla se restaura por SQL y se
// hace un guardado trivial de la sección para invalidar la caché. El color se serializa con smoke.spec (candado
// 'demo-theme'; la instantánea del color se toma ya con el candado). Capturas 1280x800 solo con SHOTS=1.
const SHOTS = process.env.SHOTS === '1'
const SHOTS_DIR = path.join(__dirname, '..', '.superpowers', 'sdd', '2026-10-15-plan-3-panel')
const ORIGINAL_COLOR = '#CB3C35'

test.describe.configure({ mode: 'serial' })
test.use({ storageState: storageStatePath('admin'), ...withTestIp('admin-settings') })

let tenantId = ''

test.beforeAll(async () => {
  tenantId = await demoTenantId()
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
  let original: { brand_color: string | null; invert_color: boolean } | null = null
  try {
    // Instantánea tras el candado: smoke.spec no cambia el color, pero así nunca se lee a mitad de otro cambio.
    const [t] = await sql`select brand_color, invert_color from tenants where id = ${tenantId}`
    original = { brand_color: t.brand_color, invert_color: t.invert_color }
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
    if (!restored && original) {
      const snap = original
      await restore(
        page,
        '/admin/configuracion/marca',
        async () => {
          await page.goto('/admin/configuracion/marca')
          await page.getByLabel('Color (hex)').fill(snap.brand_color ?? ORIGINAL_COLOR)
          await page.getByLabel('Texto oscuro').setChecked(snap.invert_color)
          await save(page)
        },
        async () => {
          await sql`update tenants set brand_color = ${snap.brand_color ?? ORIGINAL_COLOR}, invert_color = ${snap.invert_color}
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
    // after_reserve / include_previous_unpaid se retiraron (0028): ni en el panel ni en lo que se guarda.
    await expect(page.getByText('Después de apartar', { exact: true })).toHaveCount(0)
    await expect(page.locator('input[name="after_reserve"]')).toHaveCount(0)
    await badge.uncheck()
    await save(page)
    const [row] = await sql`select settings from tenants where id = ${tenantId}`
    expect(row.settings.show_verified_badge).toBe(false)
    expect(row.settings).not.toHaveProperty('after_reserve')
    expect(row.settings).not.toHaveProperty('include_previous_unpaid')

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

test('contenido: los errores de la FAQ se marcan en cada pregunta (sin guardar)', async ({ page }) => {
  await page.goto('/admin/configuracion/contenido')
  const add = page.getByRole('button', { name: 'Agregar pregunta' })
  await hydrated(add)
  await add.click()
  // La nueva pregunta es la última de la lista.
  const items = page.getByRole('list', { name: 'Preguntas frecuentes' }).getByRole('listitem')
  await expect(items.last().getByLabel(/^Texto de la pregunta \d+$/)).toHaveValue('')
  const n = await items.count()
  await page.getByLabel(`Respuesta ${n}`).fill('Solo respuesta')
  let posts = 0
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.headers()['next-action']) posts++
  })
  await page.getByRole('button', { name: 'Guardar' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'Revisa los campos marcados.' })).toBeVisible()
  await expect(page.getByRole('alert').filter({ hasText: 'Revisa las preguntas marcadas.' })).toBeVisible()
  const q = page.getByLabel(`Texto de la pregunta ${n}`)
  await expect(q).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByText('Pregunta: es obligatorio.')).toBeVisible()
  await expect(page.getByLabel(`Respuesta ${n}`)).not.toHaveAttribute('aria-invalid', 'true')
  expect(posts).toBe(0)
})

test('opciones: aviso si los ajustes guardados eran inválidos', async ({ page }) => {
  test.setTimeout(240_000)
  await lockResource('demo-options', 200_000)
  // Instantánea tras el candado: la clave que esta prueba toca y, para comprobar al final, el objeto completo.
  const [snap] = await sql`
    select settings ? 'reservation_date_timezone' as has, settings->'reservation_date_timezone' as v, settings as full_settings
    from tenants where id = ${tenantId}`
  try {
    try {
      await sql`update tenants set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{reservation_date_timezone}', '"Marte/Base"') where id = ${tenantId}`
      await clearProxyCache()
      await page.goto('/admin/configuracion')
      const notice = page.getByRole('status').filter({ hasText: 'Algunos ajustes guardados no eran válidos.' })
      await expect(notice).toBeVisible()
      await expect(notice).toContainText('Zona horaria para mostrar fechas')
    } finally {
      // Solo esa clave, al JSON exacto (o se quita si no existía).
      if (snap.has && snap.v === null) {
        // JSON null literal: `jsonb_set` con un parámetro NULL dejaría settings en NULL.
        await sql`update tenants set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{reservation_date_timezone}', 'null'::jsonb) where id = ${tenantId}`
      } else if (snap.has) {
        await sql`update tenants set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{reservation_date_timezone}', ${sql.json(snap.v as never)}) where id = ${tenantId}`
      } else {
        await sql`update tenants set settings = settings - 'reservation_date_timezone' where id = ${tenantId}`
      }
    }
    // Restaurado exactamente, aún con el candado.
    const [after] = await sql`select settings ? 'reservation_date_timezone' as has, settings->'reservation_date_timezone' as v from tenants where id = ${tenantId}`
    expect({ has: after.has, v: after.v }).toEqual({ has: snap.has, v: snap.v })
    // Invalidar cachés tras escribir por SQL: guardado sin cambios de Opciones (Server Action → updateTag) y caché
    // del proxy. El formulario carga lo restaurado, así que el objeto guardado es el mismo.
    await page.goto('/admin/configuracion')
    await expect(page.getByLabel('Mostrar folio')).toBeVisible()
    await expect(page.getByText('Algunos ajustes guardados no eran válidos.')).toHaveCount(0)
    await save(page)
    await clearProxyCache()
    const [final] = await sql`select settings as full_settings from tenants where id = ${tenantId}`
    expect(final.full_settings).toEqual(snap.full_settings)
  } finally {
    unlockResource('demo-options')
  }
})
