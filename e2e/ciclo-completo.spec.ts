import { test, expect, type Page } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import { config } from 'dotenv'
import postgres from 'postgres'
import { clearProxyCache, storageStatePath } from './admin-helpers'
import { formatPhone } from '../lib/domain/phone'

config({ path: '.env.test', quiet: true })

// Ciclo completo: crear rifa en el panel → apartar en el sitio (maquinita) → comprobante en la ventana →
// aprobar en el panel → verificador PAGADO → Inicio y CSV. Luego el panel en 390x844 (menú móvil).
// Rifa, teléfono e IP exclusivos; la limpieza borra solo lo de esta spec (rifa por id, teléfono, objetos bajo su prefijo).
const CODE = 'E2ECYC'
const PHONE = '8990009191'
const TEST_IP = '198.51.100.91'
test.use({ extraHTTPHeaders: { 'x-forwarded-for': TEST_IP } })
test.describe.configure({ mode: 'serial' })
test.use({ storageState: storageStatePath('admin') })

const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1 })
const storage = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
}).storage.from('proofs')

let tenantId = ''
let raffleId = ''
let state = 'TAMAULIPAS'
let phoneText = ''
let jpeg: Buffer
let desktopNumber = 0
let mobileNumber = 0

const pad = (n: number) => String(n).padStart(3, '0')
const proofCard = (page: Page) => page.getByRole('article', { name: `Comprobante de PRUEBA CICLO · ${phoneText}` })

async function removeProofObjects() {
  if (!tenantId || !raffleId) return
  const prefix = `${tenantId}/${raffleId}/${PHONE}`
  const { data, error } = await storage.list(prefix, { limit: 1000 })
  if (error) throw new Error(`No se pudo listar comprobantes: ${error.message}`)
  const paths = (data ?? []).filter((o) => o.id).map((o) => `${prefix}/${o.name}`)
  if (paths.length) {
    const { error: rmErr } = await storage.remove(paths)
    if (rmErr) throw new Error(`No se pudieron borrar comprobantes: ${rmErr.message}`)
  }
}

async function deleteRaffle(id: string) {
  const proofs = (await sql`select id::text from payment_proofs where raffle_id = ${id}`).map((p) => p.id as string)
  if (proofs.length) await sql`delete from audit_log where tenant_id = ${tenantId} and entity = 'payment_proof' and entity_id = any(${proofs})`
  await sql`delete from payment_proofs where raffle_id = ${id}`
  await sql`delete from tickets where raffle_id = ${id}`
  await sql`delete from reservations where raffle_id = ${id}`
  await sql`delete from raffles where id = ${id}`
}

async function cleanup() {
  const rows = await sql`select id from raffles where tenant_id = ${tenantId} and lower(code) = lower(${CODE})`
  if (!raffleId && rows[0]) raffleId = rows[0].id as string
  await removeProofObjects()
  for (const r of rows) await deleteRaffle(r.id as string)
  if (raffleId) await deleteRaffle(raffleId)
  const ids = (await sql`select id from contacts where tenant_id = ${tenantId} and phone = ${PHONE}`).map((c) => c.id as string)
  if (ids.length) {
    await sql`delete from payment_proofs where tenant_id = ${tenantId} and contact_id = any(${ids})`
    await sql`delete from tickets where tenant_id = ${tenantId} and contact_id = any(${ids})`
    await sql`delete from reservations where tenant_id = ${tenantId} and contact_id = any(${ids})`
    await sql`delete from contacts where tenant_id = ${tenantId} and id = any(${ids})`
  }
  await sql`delete from rate_limits where key in (${`reserve:phone:${tenantId}:${PHONE}`}, ${`proof:phone:${tenantId}:${PHONE}`},
    ${`reserve:ip:${TEST_IP}`}, ${`lookup:ip:${TEST_IP}`}, ${`proof:ip:${TEST_IP}`})`
}

test.beforeAll(async ({ browser }) => {
  const [t] = await sql`select id, allowed_states, settings->>'phone_format' as phone_format from tenants where slug = 'demo'`
  tenantId = t.id
  if (t.allowed_states?.length) state = t.allowed_states[0]
  phoneText = formatPhone(PHONE, t.phone_format === 'center' ? 'center' : 'north')
  const page = await browser.newPage()
  const b64 = await page.evaluate(async () => {
    const c = document.createElement('canvas')
    c.width = 320
    c.height = 480
    const ctx = c.getContext('2d')!
    ctx.fillStyle = '#f5f5f5'
    ctx.fillRect(0, 0, c.width, c.height)
    ctx.fillStyle = '#1f7a3a'
    ctx.fillRect(0, 0, c.width, 70)
    const blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/jpeg', 0.9))
    const bytes = new Uint8Array(await blob.arrayBuffer())
    let s = ''
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return btoa(s)
  })
  await page.close()
  jpeg = Buffer.from(b64, 'base64')
  await cleanup()
  raffleId = ''
})
test.afterAll(async () => {
  await cleanup()
  await sql.end()
})

async function statValue(page: Page, label: string): Promise<number> {
  const card = page.getByRole('region', { name: 'Resumen' }).locator('div, a').filter({ has: page.getByText(label, { exact: true }) }).last()
  return Number((await card.locator('p').nth(1).innerText()).replace(/[^\d.]/g, ''))
}

async function verifierPaid(page: Page, n: number) {
  await page.goto(`/${CODE}-verificador`)
  await page.getByLabel('Teléfono o número de boleto').fill(String(n))
  await page.getByRole('button', { name: 'BUSCAR' }).click()
  const card = page.getByRole('article', { name: `Boleto ${pad(n)}` })
  await expect(card).toBeVisible()
  await expect(card.getByText('PAGADO', { exact: true })).toBeVisible()
}

async function approveFirst(page: Page, n: number) {
  await expect(page.getByRole('heading', { name: 'Comprobantes', level: 1 })).toBeVisible()
  const card = proofCard(page).filter({ hasText: pad(n) })
  await expect(card).toHaveCount(1)
  await card.getByRole('button', { name: 'APROBAR' }).click()
  const dlg = page.getByRole('dialog', { name: 'Aprobar comprobante' })
  await expect(dlg.getByRole('checkbox', { name: pad(n) })).toBeChecked()
  await dlg.getByRole('button', { name: 'Aprobar 1 boleto' }).click()
  await expect(dlg).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: 'Pago aprobado' })).toBeVisible()
}

async function csvRows(page: Page): Promise<string[]> {
  const href = await page.getByRole('link', { name: 'Exportar CSV' }).getAttribute('href')
  const res = await page.request.get(href!)
  expect(res.status()).toBe(200)
  return (await res.text()).slice(1).split('\r\n').filter(Boolean)
}

test('crea la rifa en el panel con 2 paquetes y queda a la venta', async ({ page }) => {
  await page.goto('/admin/rifas/nueva')
  await expect(page.getByRole('heading', { name: 'Nueva rifa', level: 1 })).toBeVisible()
  await page.getByLabel('Código').fill(CODE)
  await page.getByLabel('Nombre').fill('Rifa ciclo E2E')
  await page.getByLabel('Título').fill('Ciclo completo E2E')
  await page.getByLabel('Total de boletos').fill('100')
  await page.getByLabel('Dígitos').fill('3')
  await page.getByLabel('A la venta').check()
  await page.getByRole('tab', { name: 'Precios' }).click()
  await page.getByLabel('Cantidad del paquete 1').fill('1')
  await page.getByLabel('Total del paquete 1').fill('59')
  await page.getByRole('button', { name: 'Agregar paquete' }).click()
  await page.getByLabel('Cantidad del paquete 2').fill('10')
  await page.getByLabel('Total del paquete 2').fill('590')
  await page.getByRole('button', { name: 'Crear rifa' }).click()
  await expect(page).toHaveURL(/\/admin\/rifas\/[0-9a-f-]{36}\?creada=1/, { timeout: 20_000 })
  await clearProxyCache() // rifa recién publicada: sin esperar el refresco del proxy
  raffleId = new URL(page.url()).pathname.split('/').pop()!
  await page.goto('/admin/rifas')
  await expect(page.getByRole('row', { name: new RegExp(CODE) })).toContainText('0 / 100')
})

test('sitio: maquinita 1 número → APARTAR → comprobante en la ventana → admin aprueba → PAGADO', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto(`/${CODE}-lista`)
  await expect(page.getByRole('heading', { name: 'Ciclo completo E2E' })).toBeVisible()
  await page.getByRole('button', { name: 'MAQUINITA DE LA SUERTE' }).click()
  await page.getByRole('button', { name: '1', exact: true }).click()
  await page.getByRole('button', { name: 'GIRAR' }).click()
  const bar = page.getByRole('region', { name: 'Tu selección' })
  await expect(bar.getByText('1 BOLETO POR $59')).toBeVisible()
  const chip = bar.getByRole('button', { name: /^Quitar \d{3}$/ })
  desktopNumber = Number((await chip.getAttribute('aria-label'))!.replace('Quitar ', ''))
  await bar.getByRole('button', { name: 'APARTAR' }).click()

  const dlg = page.getByRole('dialog', { name: 'Apartar boletos' })
  await dlg.getByLabel('Teléfono').fill(PHONE)
  await dlg.getByLabel('Nombre').fill('Prueba')
  await dlg.getByLabel('Apellido').fill('Ciclo')
  await dlg.getByLabel('Estado').selectOption(state)
  await dlg.getByRole('button', { name: 'APARTAR' }).click()
  const pay = dlg.getByRole('region', { name: 'Paga y sube tu comprobante' })
  await expect(pay).toBeVisible()
  await expect(dlg.getByRole('link', { name: /WHATSAPP/i })).toHaveCount(0)
  await pay
    .getByRole('region', { name: 'Subir comprobante de pago' })
    .getByLabel('Comprobante (imagen o PDF)')
    .setInputFiles({ name: 'comprobante.jpg', mimeType: 'image/jpeg', buffer: jpeg })
  await pay.getByRole('button', { name: 'SUBIR COMPROBANTE' }).click()
  await expect(dlg.getByText('Comprobante recibido, lo revisaremos pronto.')).toBeVisible({ timeout: 30_000 })

  // Panel: aprobar.
  await page.goto('/admin/comprobantes')
  await approveFirst(page, desktopNumber)
  await verifierPaid(page, desktopNumber)
})

test('Inicio muestra 1 vendido y el CSV trae el número como Pagado', async ({ page }) => {
  await page.goto(`/admin?rifa=${CODE}`)
  await expect(page.getByRole('heading', { name: 'Inicio', level: 1 })).toBeVisible()
  await expect.poll(() => statValue(page, 'Vendidos')).toBe(1)
  await page.goto(`/admin/boletos?rifa=${CODE}`)
  await expect(page.getByRole('heading', { name: 'Boletos', level: 1 })).toBeVisible()
  const lines = await csvRows(page)
  expect(lines[0]).toMatch(/^numero,signo,estado,/)
  expect(lines).toHaveLength(2)
  expect(lines[1]).toMatch(new RegExp(`^${pad(desktopNumber)},,Pagado,PRUEBA,CICLO,${PHONE},`))
})

test.describe('panel en móvil 390x844', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('menú móvil: Comprobantes → aprobar → Inicio → Boletos + CSV', async ({ page, request }) => {
    test.setTimeout(120_000)
    // Segundo apartado (último llamado público) + comprobante por API.
    const [row] = await sql`
      select n from generate_series(1, 100) n
      where not exists (select 1 from tickets t where t.raffle_id = ${raffleId} and t.sign = 0 and t.number = n)
      order by random() limit 1`
    mobileNumber = row.n as number
    const res = await request.post('/api/reserve', {
      data: {
        raffleId, phone: PHONE, name: 'Prueba', lastName: 'Ciclo', state,
        numbers: [mobileNumber], sign: null, source: null, idempotencyKey: crypto.randomUUID(),
      },
    })
    expect(res.status()).toBe(200)
    const up = await request.post('/api/proofs', {
      multipart: { raffleId, phone: PHONE, file: { name: 'comprobante.jpg', mimeType: 'image/jpeg', buffer: jpeg } },
    })
    expect(up.status()).toBe(200)

    const openMenu = async (item: string) => {
      await page.getByRole('button', { name: 'Menú' }).click()
      await page.getByRole('menuitem', { name: item }).click()
    }
    await page.goto('/admin')
    await expect(page.getByRole('navigation', { name: 'Panel' })).toBeHidden()
    await openMenu('Comprobantes')
    await expect(page).toHaveURL(/\/admin\/comprobantes/)
    await approveFirst(page, mobileNumber)

    await openMenu('Inicio')
    await expect(page).toHaveURL(/\/admin(\?.*)?$/)
    await page.goto(`/admin?rifa=${CODE}`)
    await expect.poll(() => statValue(page, 'Vendidos')).toBe(2)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

    await openMenu('Boletos')
    await expect(page).toHaveURL(/\/admin\/boletos/)
    await page.goto(`/admin/boletos?rifa=${CODE}`)
    const lines = await csvRows(page)
    expect(lines).toHaveLength(3)
    expect(lines.filter((l) => l.split(',')[2] === 'Pagado')).toHaveLength(2)
    expect(lines.some((l) => l.startsWith(`${pad(mobileNumber)},,Pagado,`))).toBe(true)
  })
})
