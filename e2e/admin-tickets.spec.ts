import { test, expect, type Page } from '@playwright/test'
import { credentials, storageStatePath } from './admin-helpers'
import { demoTenantId, freeNumbers, sql } from './db'
import { withTestIp } from './test-ip'
import { unpaidExpiryText } from '../lib/domain/reserve-ui'
import { TAKEN_REASON } from '../lib/admin/import-report'

// Teléfono exclusivo de esta spec. La limpieza borra solo lo de este teléfono en el cliente demo (boletos,
// liberados, reservas, contacto) y las filas de audit_log que esta corrida dejó en la rifa D001.
const PHONE = '8990007777'
test.describe.configure({ mode: 'serial' })
test.use(withTestIp('admin-tickets'))

let tenantId = ''
let adminUserId: string | null = null
let raffle: { id: string; start_from: number; total_tickets: number; digits: number; reservation_minutes: number | null }
let state = 'JALISCO'
let nums: number[] = []
/** `now()` de la BD al empezar (no el reloj del runner): la limpieza de auditoría solo toca lo de esta corrida. */
let startedAt: Date | null = null

const pad = (n: number) => String(n).padStart(raffle.digits, '0')

async function cleanup() {
  const contacts = await sql`select id from contacts where tenant_id = ${tenantId} and phone = ${PHONE}`
  const ids = contacts.map((c) => c.id as string)
  if (ids.length) {
    const res = await sql`select id from reservations where tenant_id = ${tenantId} and contact_id = any(${ids})`
    const resIds = res.map((r) => r.id as string)
    if (adminUserId && startedAt && resIds.length) {
      const touched = await sql`
        select distinct number from (
          select number from tickets where reservation_id = any(${resIds})
          union all select number from released_tickets where reservation_id = any(${resIds})) x`
      const numbers = touched.map((t) => t.number as number)
      await sql`
        delete from audit_log
        where tenant_id = ${tenantId} and entity = 'raffle' and entity_id = ${raffle.id} and user_id = ${adminUserId}
          and created_at >= ${startedAt}
          and (data->>'reservation_id' = any(${resIds})
               or exists (select 1 from jsonb_array_elements(coalesce(data->'items', '[]')) e
                          where (e->>'number')::int = any(${numbers})))`
    }
    await sql`delete from tickets where tenant_id = ${tenantId} and contact_id = any(${ids})`
    await sql`delete from released_tickets where tenant_id = ${tenantId} and (contact_id = any(${ids}) or reservation_id = any(${resIds}))`
    await sql`delete from reservations where tenant_id = ${tenantId} and contact_id = any(${ids})`
    await sql`delete from contacts where tenant_id = ${tenantId} and id = any(${ids})`
  }
}

test.beforeAll(async () => {
  tenantId = await demoTenantId()
  const [clock] = await sql`select now() as now, allowed_states from tenants where id = ${tenantId}`
  startedAt = clock.now as Date
  if (clock.allowed_states?.length) state = clock.allowed_states[0]
  const [r] = await sql`select id, start_from, total_tickets, digits, reservation_minutes from raffles where tenant_id = ${tenantId} and code = 'D001'`
  raffle = r as typeof raffle
  const [u] = await sql`select id from auth.users where email = ${credentials('admin').email}`
  adminUserId = (u?.id as string) ?? null
  await cleanup()
  nums = await freeNumbers(raffle, 4)
})
test.afterAll(async () => {
  await cleanup()
})

const rowBoxes = (page: Page) => page.getByRole('checkbox', { name: /^Seleccionar \d/ })
const toolbar = (page: Page) => page.getByRole('toolbar', { name: 'Acciones con la selección' })

test.describe('admin', () => {
  test.use({ storageState: storageStatePath('admin') })

  test('apartado manual → pagar → filtrar → liberar → exportar → importar', async ({ page }) => {
    await page.goto('/admin/boletos?rifa=D001')
    await expect(page.getByRole('heading', { name: 'Boletos', level: 1 })).toBeVisible()

    // Apartado manual de 3 números (lista con espacios y comas).
    await page.getByRole('button', { name: 'Apartado manual' }).click()
    const dlg = page.getByRole('dialog', { name: 'Apartado manual' })
    await dlg.getByLabel('Números').fill(`${nums[0]}, ${nums[1]}  ${nums[2]}`)
    await expect(dlg.getByText('3 números.')).toBeVisible()
    await dlg.getByLabel('Teléfono').fill(PHONE)
    await dlg.getByLabel('Nombre').fill('Prueba')
    await dlg.getByLabel('Apellido').fill('Boletos')
    await dlg.getByLabel('Estado').selectOption(state)
    // Aviso del plazo de pago (los apartados del panel vencen igual que los del sitio).
    await expect(dlg.getByTestId('unpaid-expiry')).toHaveText(unpaidExpiryText(raffle.reservation_minutes))
    await dlg.getByRole('button', { name: 'Apartar' }).click()
    await expect(dlg.getByText('Apartados (3)')).toBeVisible()
    await expect(dlg.getByText('Rechazados por ocupados (0)')).toBeVisible()
    await expect(dlg.getByText('Los números ocupados se rechazan; no se reemplazan.')).toBeVisible()
    await expect(dlg.getByText(`${pad(nums[0])}, ${pad(nums[1])}, ${pad(nums[2])}`)).toBeVisible()
    // Sin mensajes de WhatsApp: el resultado no ofrece enlace.
    await expect(dlg.getByRole('link', { name: /WhatsApp/i })).toHaveCount(0)
    await dlg.getByRole('button', { name: 'Listo' }).click()

    // Aparecen en la tabla (búsqueda por teléfono, en la URL).
    await page.getByLabel('Buscar', { exact: true }).fill(PHONE)
    await page.getByLabel('Buscar', { exact: true }).press('Enter')
    await expect(page).toHaveURL(new RegExp(`q=${PHONE}`))
    await expect(rowBoxes(page)).toHaveCount(3)
    await expect(page.getByRole('cell', { name: 'PRUEBA BOLETOS' }).first()).toBeVisible()

    // Marcar 1 pagado.
    await page.getByRole('checkbox', { name: `Seleccionar ${pad(nums[0])}` }).check()
    await expect(toolbar(page).getByText('1 seleccionados')).toBeVisible()
    await toolbar(page).getByRole('button', { name: 'Marcar pagado' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Confirmar pago' }).click()
    await expect(page.getByText('1 boleto marcado como pagado.')).toBeVisible()
    await expect(toolbar(page).getByText('3 boletos')).toBeVisible()

    // Filtro "Pagado" → 1.
    await page.getByLabel('Estado', { exact: true }).selectOption({ label: 'Pagado' })
    await expect(page).toHaveURL(/status=paid/)
    await expect(rowBoxes(page)).toHaveCount(1)
    await expect(page.getByRole('checkbox', { name: `Seleccionar ${pad(nums[0])}` })).toBeVisible()

    // Liberar un pagado → error en español, nada cambia.
    await page.getByRole('checkbox', { name: `Seleccionar ${pad(nums[0])}` }).check()
    await toolbar(page).getByRole('button', { name: 'Liberar' }).click()
    let release = page.getByRole('dialog', { name: 'Liberar boletos' })
    await release.getByLabel('Motivo').fill('prueba e2e')
    await release.getByRole('button', { name: 'Liberar' }).click()
    await expect(release.getByText('Hay boletos pagados en la selección; no se pueden liberar.')).toBeVisible()
    await release.getByRole('button', { name: 'Cancelar' }).click()

    // Liberar 1 no pagado con motivo → desaparece.
    await page.getByLabel('Estado', { exact: true }).selectOption({ label: 'Todos' })
    await expect(page).not.toHaveURL(/status=/)
    await expect(rowBoxes(page)).toHaveCount(3)
    await page.getByRole('checkbox', { name: `Seleccionar ${pad(nums[1])}` }).check()
    await toolbar(page).getByRole('button', { name: 'Liberar' }).click()
    release = page.getByRole('dialog', { name: 'Liberar boletos' })
    await expect(release.getByLabel('Motivo')).toHaveAttribute('required', '')
    await release.getByLabel('Motivo').fill('Cliente canceló (e2e)')
    await release.getByRole('button', { name: 'Liberar' }).click()
    await expect(page.getByText('1 boleto liberado.')).toBeVisible()
    await expect(rowBoxes(page)).toHaveCount(2)
    await expect(page.getByRole('checkbox', { name: `Seleccionar ${pad(nums[1])}` })).toHaveCount(0)
    const [rel] = await sql`select reason, released_by from released_tickets where raffle_id = ${raffle.id} and number = ${nums[1]} order by released_at desc limit 1`
    expect(rel).toMatchObject({ reason: 'Cliente canceló (e2e)', released_by: adminUserId })

    // Exportar CSV con el filtro Pagado: cabecera + 1 fila.
    await page.getByLabel('Estado', { exact: true }).selectOption({ label: 'Pagado' })
    await expect(rowBoxes(page)).toHaveCount(1)
    const exportHref = await page.getByRole('link', { name: 'Exportar CSV' }).getAttribute('href')
    expect(exportHref).toContain('status=paid')
    const res = await page.request.get(exportHref!)
    expect(res.status()).toBe(200)
    expect(res.headers()['content-disposition']).toBe('attachment; filename="boletos-D001.csv"')
    expect(res.headers()['content-type']).toContain('text/csv')
    const body = await res.text()
    expect(body.charCodeAt(0)).toBe(0xfeff)
    const lines = body.slice(1).split('\r\n').filter(Boolean)
    expect(lines[0]).toBe('numero,signo,estado,nombre,apellido,telefono,estado_mx,vendedor,origen,folio,apartado,pagado,comentario')
    expect(lines).toHaveLength(2)
    expect(lines[1]).toMatch(new RegExp(`^${pad(nums[0])},,Pagado,PRUEBA,BOLETOS,${PHONE},`))

    // El botón descarga el archivo con fetch; un error del servidor se muestra en pantalla (no se baja un archivo).
    const download = page.waitForEvent('download')
    await page.getByRole('link', { name: 'Exportar CSV' }).click()
    expect((await download).suggestedFilename()).toBe('boletos-D001.csv')
    await page.route('**/admin/boletos/export?**', (r) =>
      r.fulfill({ status: 500, contentType: 'text/plain; charset=utf-8', body: 'Ocurrió un error, intenta de nuevo.' }),
    )
    let downloads = 0
    page.on('download', () => downloads++)
    await page.getByRole('link', { name: 'Exportar CSV' }).click()
    await expect(page.getByRole('alert').filter({ hasText: 'No se pudo exportar: Ocurrió un error, intenta de nuevo.' })).toBeVisible()
    expect(downloads).toBe(0)
    await page.unroute('**/admin/boletos/export?**')

    // Una respuesta 200 que no es CSV (p. ej. HTML) tampoco se guarda.
    await page.route('**/admin/boletos/export?**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<html>login</html>' }))
    await page.getByRole('link', { name: 'Exportar CSV' }).click()
    await expect(page.getByRole('alert').filter({ hasText: 'No se pudo exportar: Ocurrió un error' })).toBeVisible()
    await page.unroute('**/admin/boletos/export?**')
    expect(downloads).toBe(0)

    // Importar CSV: vista previa con errores por línea, luego resumen. El número ya ocupado (nums[0]) se rechaza, no se reemplaza.
    await page.getByRole('button', { name: 'Importar CSV' }).click()
    const imp = page.getByRole('dialog', { name: 'Importar CSV' })
    await expect(imp.getByTestId('unpaid-expiry')).toHaveText(
      `${unpaidExpiryText(raffle.reservation_minutes)} Las filas con pagado = sí quedan pagadas al importar.`,
    )
    await imp.getByLabel('Archivo CSV').setInputFiles({
      name: 'boletos.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(`﻿numero,telefono,nombre,apellido,estado_mx,pagado\r\n${nums[3]},${PHONE},Prueba,Boletos,${state},si\r\n${nums[0]},${PHONE},Prueba,Boletos,${state},si\r\nabc,${PHONE},X,,,no\r\n`),
    })
    await expect(imp.getByText('Línea 4: Número inválido: «abc».')).toBeVisible()
    await imp.getByRole('button', { name: 'Importar 2 filas' }).click()
    const summary = imp.getByRole('status', { name: 'Resumen de la importación' })
    await expect(summary).toBeVisible()
    for (const [label, n] of [['Apartados', '1'], ['Rechazados', '1'], ['Pagados', '1'], ['Errores', '0']]) {
      await expect(summary.locator('div').filter({ has: page.getByText(label, { exact: true }) }).locator('dd')).toHaveText(n)
    }
    // Reporte por fila: línea, número y motivo (el error del archivo y el ocupado).
    const report = imp.getByRole('table', { name: 'Filas no importadas' })
    await expect(report.getByRole('row')).toHaveCount(3)
    await expect(report.getByRole('row').nth(1)).toHaveText(['3', pad(nums[0]), TAKEN_REASON].join(''))
    await expect(report.getByRole('row').nth(2)).toHaveText(['4', '—', 'Número inválido: «abc».'].join(''))
    const reportFile = page.waitForEvent('download')
    await imp.getByRole('button', { name: 'Descargar reporte' }).click()
    expect((await reportFile).suggestedFilename()).toBe('importacion-D001-reporte.csv')
    await expect(summary.getByText('Reemplazados')).toHaveCount(0)
    await imp.getByRole('button', { name: 'Listo' }).click()
    await expect(rowBoxes(page)).toHaveCount(2)

    // Página fuera de rango (como tras liberar lo último de la última página) → última página válida.
    await page.goto(`/admin/boletos?rifa=D001&q=${PHONE}&page=3`)
    await expect(page).not.toHaveURL(/page=/)
    await expect(rowBoxes(page)).toHaveCount(3)

    // Sesión vencida (sin cookies en este contexto; la sesión guardada sigue válida para otras specs): el proxy
    // redirige al login y el HTML no se guarda como CSV: aviso en pantalla, sin descarga.
    let late = 0
    page.on('download', () => late++)
    await page.context().clearCookies()
    await page.getByRole('link', { name: 'Exportar CSV' }).click()
    await expect(page.getByRole('alert').filter({ hasText: 'No se pudo exportar: Tu sesión expiró, vuelve a iniciar sesión.' })).toBeVisible()
    expect(late).toBe(0)
  })
})

test.describe('vendedor', () => {
  test.use({ storageState: storageStatePath('seller') })

  test('ve solo Marcar pagado y Comentario; no puede exportar', async ({ page }) => {
    await page.goto('/admin/boletos?rifa=D001')
    await expect(page.getByRole('heading', { name: 'Boletos', level: 1 })).toBeVisible()
    await expect(toolbar(page).getByRole('button', { name: 'Marcar pagado' })).toBeVisible()
    await expect(toolbar(page).getByRole('button', { name: 'Comentario' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Liberar' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Reasignar' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Apartado manual' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Exportar CSV' })).toHaveCount(0)
    await expect(page.getByLabel('Vendedor')).toHaveCount(0)
    const res = await page.request.get('/admin/boletos/export?rifa=D001')
    expect(res.status()).toBe(403)
  })
})
