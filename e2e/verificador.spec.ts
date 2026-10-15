import { mkdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { test, expect } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import { config } from 'dotenv'
import postgres from 'postgres'
import { lockTestPhone, unlockTestPhone } from './phone-lock'

config({ path: '.env.test', quiet: true })

// Mismo teléfono de prueba que apartar.spec.ts: la limpieza solo toca lo de este teléfono en el cliente demo.
const PHONE = '8990001234'
const FIXTURE = path.join(__dirname, 'fixtures', 'comprobante.jpg')
const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1 })
const storage = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
}).storage.from('proofs')
test.describe.configure({ mode: 'serial' })

let tenantId = ''
let raffle: { id: string; start_from: number; total_tickets: number; digits: number }

/** Borra solo los objetos bajo `<demo>/<D001>/8990001234/` (nunca fuera de ese prefijo). */
async function removeProofObjects() {
  if (!tenantId || !raffle) return
  const prefix = `${tenantId}/${raffle.id}/${PHONE}`
  const { data, error } = await storage.list(prefix, { limit: 1000 })
  if (error) throw new Error(`No se pudo listar comprobantes: ${error.message}`)
  const paths = (data ?? []).filter((o) => o.id).map((o) => `${prefix}/${o.name}`)
  if (paths.some((p) => !p.startsWith(`${prefix}/`))) throw new Error('ruta fuera del prefijo de prueba')
  if (paths.length) {
    const { error: rmErr } = await storage.remove(paths)
    if (rmErr) throw new Error(`No se pudieron borrar comprobantes: ${rmErr.message}`)
  }
}

async function cleanup() {
  const ids = (await sql`select id from contacts where tenant_id = ${tenantId} and phone = ${PHONE}`).map((c) => c.id as string)
  if (ids.length) {
    await sql`delete from payment_proofs where tenant_id = ${tenantId} and contact_id in ${sql(ids)}`
    await sql`delete from tickets where tenant_id = ${tenantId} and contact_id in ${sql(ids)}`
    await sql`delete from reservations where tenant_id = ${tenantId} and contact_id in ${sql(ids)}`
  }
  await sql`delete from contacts where tenant_id = ${tenantId} and phone = ${PHONE}`
  await sql`delete from rate_limits where key in (${`reserve:phone:${tenantId}:${PHONE}`}, ${`proof:phone:${tenantId}:${PHONE}`})`
  await removeProofObjects()
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000) // puede esperar a que apartar.spec.ts libere el teléfono
  await lockTestPhone(PHONE)
  const [t] = await sql`select id from tenants where slug = 'demo'`
  tenantId = t.id
  const [r] = await sql`
    select id, start_from, total_tickets, digits from raffles where tenant_id = ${tenantId} and code = 'D001'`
  raffle = r as typeof raffle

  // Comprobante de ≈3 MB: ruido dibujado en un canvas y exportado como JPEG.
  const page = await browser.newPage()
  const b64 = await page.evaluate(async () => {
    const c = document.createElement('canvas')
    c.width = 2400
    c.height = 1800
    const ctx = c.getContext('2d')!
    const img = ctx.createImageData(c.width, c.height)
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.random() * 255
      img.data[i] = v
      img.data[i + 1] = (v + Math.random() * 60) % 255
      img.data[i + 2] = 255 - v
      img.data[i + 3] = 255
    }
    ctx.putImageData(img, 0, 0)
    const blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/jpeg', 0.85))
    const bytes = new Uint8Array(await blob.arrayBuffer())
    let s = ''
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return btoa(s)
  })
  await page.close()
  mkdirSync(path.dirname(FIXTURE), { recursive: true })
  writeFileSync(FIXTURE, Buffer.from(b64, 'base64'))
  await cleanup()
})

test.afterAll(async () => {
  await cleanup()
  unlockTestPhone(PHONE)
  await sql.end()
})

async function freeNumber(): Promise<number> {
  const [row] = await sql`
    select n from generate_series(${raffle.start_from}::int, ${raffle.start_from + raffle.total_tickets - 1}::int) n
    where not exists (select 1 from tickets t where t.raffle_id = ${raffle.id} and t.sign = 0 and t.number = n)
    order by random() limit 1`
  return row.n as number
}

test('verificador: buscar por teléfono, subir comprobante → EN REVISIÓN; boleto digital descargable', async ({ page, request }) => {
  test.setTimeout(90_000)
  const size = statSync(FIXTURE).size
  expect(size).toBeGreaterThan(2_000_000)
  expect(size).toBeLessThan(10 * 1024 * 1024) // el navegador lo comprime a ≤ 2 MB (máx 4 MB al subir)

  const n = await freeNumber()
  const fmt = String(n).padStart(raffle.digits, '0')
  const res = await request.post('/api/reserve', {
    data: {
      raffleId: raffle.id, phone: PHONE, name: 'Prueba', lastName: 'E2E', state: 'TAMAULIPAS',
      numbers: [n], sign: null, source: null, idempotencyKey: crypto.randomUUID(),
    },
  })
  expect(res.status()).toBe(200)
  expect((await res.json()).result.ok).toEqual([n])

  await page.goto('/D001-verificador')
  await page.getByLabel('Teléfono o número de boleto').fill(PHONE)
  await page.getByRole('button', { name: 'BUSCAR' }).click()
  const card = page.getByRole('article', { name: `Boleto ${fmt}` })
  await expect(card).toBeVisible()
  await expect(card.getByText('NO PAGADO')).toBeVisible()
  await expect(card.getByText('PRU*** E2E***')).toBeVisible()

  const uploader = page.getByRole('region', { name: 'Subir comprobante de pago' })
  await uploader.getByLabel('Comprobante (imagen o PDF)').setInputFiles(FIXTURE)
  const posted = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/api/proofs'))
  await uploader.getByRole('button', { name: 'SUBIR COMPROBANTE' }).click()
  const sentSize = (await posted).postDataBuffer()?.length ?? 0
  expect(sentSize).toBeLessThan(size) // se comprimió en el navegador
  await expect(page.getByText('Comprobante recibido, lo revisaremos pronto.')).toBeVisible({ timeout: 30_000 })
  await expect(card.getByText('EN REVISIÓN')).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'Tu comprobante está en revisión.' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Subir comprobante de pago' })).toHaveCount(0)

  await card.getByRole('link', { name: 'VER BOLETO' }).click()
  await expect(page).toHaveURL(`/D001-boleto?n=${n}`)
  const ticket = page.getByRole('article', { name: `Boleto ${fmt}` })
  await expect(ticket.getByText(fmt, { exact: true })).toBeVisible()
  await expect(ticket.getByText('EN REVISIÓN')).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'DESCARGAR BOLETO' }).click()
  expect((await download).suggestedFilename()).toBe(`boleto-D001-${fmt}.png`)
})

test('verificador: número sin boleto, dato inválido y boleto disponible', async ({ page }) => {
  const n = await freeNumber()
  await page.goto(`/D001-verificador?q=${n}`)
  await expect(page.getByLabel('Teléfono o número de boleto')).toHaveValue(String(n))
  await expect(
    page.getByText('No encontramos boletos con ese dato. Si no pagaste a tiempo, tus boletos pudieron liberarse.'),
  ).toBeVisible()

  let calls = 0
  page.on('request', (r) => {
    if (r.url().includes('/api/tickets')) calls++
  })
  await page.getByLabel('Teléfono o número de boleto').fill('abc')
  await page.getByRole('button', { name: 'BUSCAR' }).click()
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('Revisa los datos e intenta de nuevo.')
  expect(calls).toBe(0)

  await page.goto(`/D001-boleto?n=${n}`)
  await expect(page.getByText('Este boleto está disponible')).toBeVisible()
  await expect(page.getByRole('link', { name: /APARTAR/ })).toHaveAttribute('href', '/D001-lista')

  await page.goto('/D001-boleto')
  await expect(page.getByText('Ingresa un número de boleto')).toBeVisible()
  await page.getByLabel('Número de boleto').fill(String(n))
  await page.getByRole('button', { name: 'VER BOLETO' }).click()
  await expect(page).toHaveURL(`/D001-boleto?n=${n}`)
  await expect(page.getByText('Este boleto está disponible')).toBeVisible()
})

test('verificador: el cargador no conserva el archivo entre búsquedas; teléfono nunca en la URL', async ({ page, request }) => {
  test.setTimeout(90_000)
  // Boleto nuevo sin comprobante para que vuelva a aparecer el cargador.
  const n = await freeNumber()
  const res = await request.post('/api/reserve', {
    data: {
      raffleId: raffle.id, phone: PHONE, name: 'Prueba', lastName: 'E2E', state: 'TAMAULIPAS',
      numbers: [n], sign: null, source: null, idempotencyKey: crypto.randomUUID(),
    },
  })
  expect(res.status()).toBe(200)

  const ticketCalls: { method: string; url: string }[] = []
  page.on('request', (r) => {
    if (r.url().includes('/api/tickets')) ticketCalls.push({ method: r.method(), url: r.url() })
  })

  // ?q=<teléfono> se ignora: no se prellena ni se busca.
  await page.goto(`/D001-verificador?q=${PHONE}`)
  await expect(page.getByLabel('Teléfono o número de boleto')).toHaveValue('')

  const input = page.getByLabel('Teléfono o número de boleto')
  const uploader = page.getByRole('region', { name: 'Subir comprobante de pago' })
  await input.fill(PHONE)
  await page.getByRole('button', { name: 'BUSCAR' }).click()
  await expect(uploader).toBeVisible()
  await uploader.getByLabel('Comprobante (imagen o PDF)').setInputFiles(FIXTURE)
  await expect(uploader.getByText('comprobante.jpg')).toBeVisible()

  await input.fill(String(n))
  await page.getByRole('button', { name: 'BUSCAR' }).click()
  await expect(page.getByRole('article', { name: `Boleto ${String(n).padStart(raffle.digits, '0')}` })).toBeVisible()
  await expect(uploader).toHaveCount(0)

  await input.fill(PHONE)
  await page.getByRole('button', { name: 'BUSCAR' }).click()
  await expect(uploader).toBeVisible()
  await expect(uploader.getByText('Ningún archivo seleccionado')).toBeVisible()
  await expect(uploader.getByRole('button', { name: 'SUBIR COMPROBANTE' })).toBeDisabled()

  expect(ticketCalls.length).toBeGreaterThanOrEqual(3)
  for (const c of ticketCalls) {
    expect(c.method).toBe('POST')
    expect(c.url).not.toContain(PHONE)
  }
})
