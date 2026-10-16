import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { test, expect } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import postgres from 'postgres'
import { clearProxyCache, storageStatePath } from './admin-helpers'

// Rifa y teléfono exclusivos de esta spec: la limpieza borra solo la rifa E2E01 (por id), lo de este
// teléfono en el cliente demo y las imágenes que la prueba subió.
const CODE = 'E2E01'
const PHONE = '8990006606'
const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1 })
const storage = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
}).storage.from('public-assets')

test.describe.configure({ mode: 'serial' })
test.use({ storageState: storageStatePath('admin') })

let tenantId = ''
let raffleId = ''
let state = 'JALISCO'
const uploaded: string[] = []

async function deleteRaffle(id: string) {
  await sql`delete from tickets where raffle_id = ${id}`
  await sql`delete from reservations where raffle_id = ${id}`
  await sql`delete from payment_proofs where raffle_id = ${id}`
  await sql`delete from raffles where id = ${id}`
}

async function cleanup() {
  // Restos de una corrida previa: se localiza el id por código y se borra por id.
  const rows = await sql`select id from raffles where tenant_id = ${tenantId} and code = ${CODE}`
  for (const r of rows) await deleteRaffle(r.id as string)
  if (raffleId) await deleteRaffle(raffleId)
  await sql`delete from contacts where tenant_id = ${tenantId} and phone = ${PHONE}`
  await sql`delete from rate_limits where key = ${`reserve:phone:${tenantId}:${PHONE}`}`
  if (uploaded.length) await storage.remove(uploaded.splice(0))
}

test.beforeAll(async () => {
  const [t] = await sql`select id, allowed_states from tenants where slug = 'demo'`
  tenantId = t.id
  if (t.allowed_states?.length) state = t.allowed_states[0]
  await cleanup()
})
test.afterAll(async () => {
  await cleanup()
  await sql.end()
})

/** Ruta en el bucket a partir de la URL pública (`…/public-assets/<ruta>`). */
function storagePath(url: string): string {
  const marker = '/public-assets/'
  return decodeURIComponent(url.slice(url.indexOf(marker) + marker.length))
}

test('crea la rifa E2E01 con 2 paquetes y una imagen; aparece en la lista y en el sitio', async ({ page }) => {
  await page.goto('/admin/rifas')
  await expect(page.getByRole('heading', { name: 'Rifas', level: 1 })).toBeVisible()
  await page.getByRole('link', { name: 'NUEVA RIFA' }).click()
  await expect(page.getByRole('heading', { name: 'Nueva rifa', level: 1 })).toBeVisible()

  await page.getByLabel('Código').fill(CODE)
  await page.getByLabel('Nombre').fill('Rifa de prueba E2E')
  await page.getByLabel('Título').fill('Gran rifa E2E')
  await page.getByLabel('Total de boletos').fill('100')
  // Validación instantánea con el mismo esquema: 1..100 necesita 3 dígitos.
  await page.getByLabel('Dígitos').fill('2')
  await page.getByLabel('Dígitos').blur()
  await expect(page.getByText(/Dígitos insuficientes: el último boleto \(100\) necesita 3/)).toBeVisible()
  await page.getByLabel('Dígitos').fill('3')
  await expect(page.getByText(/Dígitos insuficientes/)).toHaveCount(0)
  await page.getByLabel('A la venta').check()

  await page.getByRole('tab', { name: 'Premio' }).click()
  await page.getByLabel('Subir imágenes del premio').setInputFiles(path.join(__dirname, 'fixtures', 'comprobante.jpg'))
  const img = page.getByRole('img', { name: 'Imagen del premio 1' })
  await expect(img).toBeVisible({ timeout: 20_000 })
  const src = (await img.getAttribute('src'))!
  uploaded.push(storagePath(src))
  expect(uploaded[0]).toMatch(new RegExp(`^${tenantId}/prize/[0-9a-f-]{36}\\.jpg$`))
  await page.getByLabel('Descripción del premio (HTML)').fill('<p><strong>Premio</strong><script>x()</script></p>')
  await expect(page.getByLabel('Vista previa de la descripción').locator('strong')).toHaveText('Premio')
  await expect(page.getByLabel('Vista previa de la descripción').locator('script')).toHaveCount(0)

  await page.getByRole('tab', { name: 'Precios' }).click()
  await page.getByLabel('Cantidad del paquete 1').fill('1')
  await page.getByLabel('Total del paquete 1').fill('59')
  await page.getByRole('button', { name: 'Agregar paquete' }).click()
  await page.getByLabel('Cantidad del paquete 2').fill('10')
  await page.getByLabel('Total del paquete 2').fill('590')
  await expect(page.getByTestId('price-preview')).toHaveText('17 boletos = $1,003')

  await page.getByRole('button', { name: 'Crear rifa' }).click()
  await expect(page).toHaveURL(/\/admin\/rifas\/[0-9a-f-]{36}\?creada=1/, { timeout: 20_000 })
  await clearProxyCache() // rifa recién publicada: sin esperar el refresco del proxy
  raffleId = new URL(page.url()).pathname.split('/').pop()!
  await expect(page.getByText('Rifa creada.')).toBeVisible()

  const pk = await sql`select qty, total from raffle_price_packages where raffle_id = ${raffleId} order by qty`
  expect(pk.map((p) => [p.qty, Number(p.total)])).toEqual([[1, 59], [10, 590]])

  await page.goto('/admin/rifas')
  const row = page.getByRole('row', { name: new RegExp(CODE) })
  await expect(row).toBeVisible()
  await expect(row).toContainText('Rifa de prueba E2E')
  await expect(row).toContainText('Activa')
  await expect(row).toContainText('0 / 100')

  await page.goto(`/${CODE}-lista`)
  await expect(page.getByRole('heading', { name: 'Gran rifa E2E' })).toBeVisible()
})

test('editar el título se ve en el sitio público', async ({ page }) => {
  expect(raffleId).not.toBe('')
  await page.goto(`/admin/rifas/${raffleId}`)
  await expect(page.getByLabel('Título')).toHaveValue('Gran rifa E2E')
  await page.getByLabel('Título').fill('Gran rifa E2E editada')
  await page.getByRole('button', { name: 'Guardar' }).click()
  await expect(page.getByText('Rifa guardada')).toBeVisible({ timeout: 20_000 })

  await page.goto(`/${CODE}-lista`)
  await expect(page.getByRole('heading', { name: 'Gran rifa E2E editada' })).toBeVisible()
})

test('con un boleto apartado, "Total de boletos" queda deshabilitado', async ({ page, request }) => {
  expect(raffleId).not.toBe('')
  const res = await request.post('/api/reserve', {
    data: {
      raffleId,
      phone: PHONE,
      name: 'Prueba',
      lastName: 'Rifas',
      state,
      numbers: [7],
      sign: null,
      source: null,
      idempotencyKey: randomUUID(),
    },
  })
  expect(res.ok()).toBeTruthy()

  await page.goto(`/admin/rifas/${raffleId}`)
  await expect(page.getByLabel('Total de boletos')).toBeDisabled()
  await expect(page.getByLabel('Dígitos')).toBeDisabled()
  await expect(page.getByText('No se puede cambiar: la rifa ya tiene boletos.')).toBeVisible()
  await expect(page.getByLabel('Código')).toBeEnabled()
})

test.describe('vendedor', () => {
  test.use({ storageState: storageStatePath('seller') })

  test('no entra a rifas ni al editor', async ({ page }) => {
    for (const url of ['/admin/rifas', '/admin/rifas/nueva']) {
      await page.goto(url)
      await expect(page).toHaveURL(/\/admin\/denegado$/)
    }
  })
})
