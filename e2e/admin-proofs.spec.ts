import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import { config } from 'dotenv'
import postgres from 'postgres'
import { storageStatePath } from './admin-helpers'
import { formatPhone } from '../lib/domain/phone'

config({ path: '.env.test', quiet: true })

// Teléfono exclusivo de esta spec. La limpieza toca solo lo de este teléfono en el cliente demo: boletos,
// reservas, comprobantes (+ su audit_log), contacto, llaves de rate limit y los objetos de Storage bajo
// `<demo>/<D001>/8990006666/`.
const PHONE = '8990006666'
const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1 })
const storage = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
}).storage.from('proofs')
test.describe.configure({ mode: 'serial' })

let tenantId = ''
let raffle: { id: string; name: string; start_from: number; total_tickets: number; digits: number }
let state = 'TAMAULIPAS'
let phoneText = ''
let jpeg: Buffer

const pad = (n: number) => String(n).padStart(raffle.digits, '0')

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
    const proofs = (await sql`select id::text from payment_proofs where tenant_id = ${tenantId} and contact_id = any(${ids})`).map(
      (p) => p.id as string,
    )
    if (proofs.length) {
      await sql`delete from audit_log where tenant_id = ${tenantId} and entity = 'payment_proof' and entity_id = any(${proofs})`
    }
    await sql`delete from payment_proofs where tenant_id = ${tenantId} and contact_id = any(${ids})`
    await sql`delete from tickets where tenant_id = ${tenantId} and contact_id = any(${ids})`
    await sql`delete from reservations where tenant_id = ${tenantId} and contact_id = any(${ids})`
    await sql`delete from contacts where tenant_id = ${tenantId} and id = any(${ids})`
  }
  await sql`delete from rate_limits where key in (${`reserve:phone:${tenantId}:${PHONE}`}, ${`proof:phone:${tenantId}:${PHONE}`})`
  await removeProofObjects()
}

test.beforeAll(async ({ browser }) => {
  const [t] = await sql`select id, allowed_states, settings->>'phone_format' as phone_format from tenants where slug = 'demo'`
  tenantId = t.id
  if (t.allowed_states?.length) state = t.allowed_states[0]
  phoneText = formatPhone(PHONE, t.phone_format === 'center' ? 'center' : 'north')
  const [r] = await sql`
    select id, name, start_from, total_tickets, digits from raffles where tenant_id = ${tenantId} and code = 'D001'`
  raffle = r as typeof raffle

  // Comprobante pequeño (JPEG real dibujado en un canvas) para que la miniatura cargue.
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
    ctx.fillStyle = '#ffffff'
    ctx.font = 'bold 26px sans-serif'
    ctx.fillText('TRANSFERENCIA', 24, 46)
    ctx.fillStyle = '#222222'
    ctx.font = '22px sans-serif'
    ctx.fillText('Monto: $59.00 MXN', 24, 140)
    ctx.fillText('Referencia: E2E', 24, 190)
    const blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/jpeg', 0.9))
    const bytes = new Uint8Array(await blob.arrayBuffer())
    let s = ''
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return btoa(s)
  })
  await page.close()
  jpeg = Buffer.from(b64, 'base64')
  await cleanup()
})

test.afterAll(async () => {
  await cleanup()
  await sql.end()
})

async function freeNumber(): Promise<number> {
  const [row] = await sql`
    select n from generate_series(${raffle.start_from}::int, ${raffle.start_from + raffle.total_tickets - 1}::int) n
    where not exists (select 1 from tickets t where t.raffle_id = ${raffle.id} and t.sign = 0 and t.number = n)
    order by random() limit 1`
  return row.n as number
}

/** Aparta 1 boleto en el sitio público y sube un comprobante (como lo hace el verificador). */
async function reserveAndUpload(request: APIRequestContext): Promise<number> {
  const n = await freeNumber()
  const res = await request.post('/api/reserve', {
    data: {
      raffleId: raffle.id, phone: PHONE, name: 'Prueba', lastName: 'Comprobante', state,
      numbers: [n], sign: null, source: null, idempotencyKey: crypto.randomUUID(),
    },
  })
  expect(res.status()).toBe(200)
  expect((await res.json()).result.ok).toEqual([n])
  const up = await request.post('/api/proofs', {
    multipart: {
      raffleId: raffle.id,
      phone: PHONE,
      file: { name: 'comprobante.jpg', mimeType: 'image/jpeg', buffer: jpeg },
    },
  })
  expect(up.status()).toBe(200)
  return n
}

async function verifierCard(page: Page, n: number) {
  await page.goto('/D001-verificador')
  await page.getByLabel('Teléfono o número de boleto').fill(String(n))
  await page.getByRole('button', { name: 'BUSCAR' }).click()
  const card = page.getByRole('article', { name: `Boleto ${pad(n)}` })
  await expect(card).toBeVisible()
  return card
}

const proofCard = (page: Page) => page.getByRole('article', { name: `Comprobante de PRUEBA COMPROBANTE · ${phoneText}` })

test.describe('admin', () => {
  test.use({ storageState: storageStatePath('admin') })

  test('apartar + comprobante → Pendientes con miniatura → APROBAR → verificador PAGADO', async ({ page, request }) => {
    test.setTimeout(90_000)
    await page.route('https://api.whatsapp.com/**', (r) => r.abort())
    const n = await reserveAndUpload(request)

    await page.goto('/admin/comprobantes')
    await expect(page.getByRole('heading', { name: 'Comprobantes', level: 1 })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Pendientes' })).toHaveAttribute('aria-current', 'page')
    const card = proofCard(page)
    await expect(card).toHaveCount(1)
    await expect(card.getByText(`${raffle.name}`)).toBeVisible()
    await expect(card.getByText(pad(n), { exact: true })).toBeVisible()
    await expect(card.getByText('En revisión', { exact: true })).toBeVisible()
    await expect(card.getByText('Total esperado:')).toBeVisible()

    // Miniatura: URL firmada del bucket privado que sí carga.
    const thumb = card.getByRole('img', { name: 'Miniatura del comprobante' })
    await expect(thumb).toHaveAttribute('src', /\/storage\/v1\/object\/sign\/proofs\/.+token=/)
    await expect.poll(() => thumb.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBeGreaterThan(0)
    await card.getByRole('button', { name: 'Ver comprobante completo' }).click()
    const viewer = page.getByRole('dialog', { name: /Comprobante de PRUEBA COMPROBANTE/ })
    await expect(viewer.getByRole('img', { name: 'Comprobante de PRUEBA COMPROBANTE' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(viewer).toHaveCount(0)

    await card.getByRole('button', { name: 'APROBAR' }).click()
    const dlg = page.getByRole('dialog', { name: 'Aprobar comprobante' })
    await expect(dlg.getByRole('checkbox', { name: pad(n) })).toBeChecked()
    await dlg.getByRole('button', { name: 'Aprobar 1 boleto' }).click()
    await expect(dlg).toHaveCount(0)

    const notice = page.getByRole('status').filter({ hasText: 'Pago aprobado' })
    await expect(notice).toContainText('PRUEBA COMPROBANTE')
    const wa = notice.getByRole('link', { name: 'WHATSAPP: PAGO CONFIRMADO' })
    const href = (await wa.getAttribute('href'))!
    const url = new URL(href)
    expect(url.origin + url.pathname).toBe('https://api.whatsapp.com/send')
    expect(url.searchParams.get('phone')).toMatch(new RegExp(`${PHONE}$`))
    const text = url.searchParams.get('text')!
    expect(text).toContain('¡Hola PRUEBA COMPROBANTE!')
    expect(text).toContain(`Confirmamos tu pago de *${raffle.name}*.`)
    expect(text).toContain(`*Boletos pagados:*\n*${pad(n)}*\n`)
    await expect(wa).toHaveAttribute('target', '_blank')
    await expect(wa).toHaveAttribute('rel', /noopener/)
    await expect(proofCard(page)).toHaveCount(0)

    // Aprobados: la tarjeta queda con su enlace.
    await page.getByRole('link', { name: 'Aprobados' }).click()
    await expect(page).toHaveURL(/estado=approved/)
    const approved = proofCard(page)
    await expect(approved.getByText('Pagado', { exact: true })).toBeVisible()
    await expect(approved.getByRole('link', { name: 'WHATSAPP: PAGO CONFIRMADO' })).toBeVisible()

    const v = await verifierCard(page, n)
    await expect(v.getByText('PAGADO', { exact: true })).toBeVisible()
  })

  test('RECHAZAR con motivo → boletos vuelven a apartado → verificador NO PAGADO', async ({ page, request }) => {
    test.setTimeout(90_000)
    const n = await reserveAndUpload(request)

    await page.goto('/admin/comprobantes?estado=pending')
    const card = proofCard(page)
    await expect(card).toHaveCount(1)
    await card.getByRole('button', { name: 'RECHAZAR' }).click()
    const dlg = page.getByRole('dialog', { name: 'Rechazar comprobante' })
    await expect(dlg.getByText(/vuelven a "apartado" con una nueva fecha límite/)).toBeVisible()
    await dlg.getByRole('button', { name: 'Rechazar' }).click()
    // Motivo obligatorio: el formulario no se envía sin él.
    await expect(dlg).toBeVisible()
    expect(await dlg.getByLabel('Motivo').evaluate((e: HTMLTextAreaElement) => e.validity.valueMissing)).toBe(true)
    await dlg.getByLabel('Motivo').fill('El monto no coincide')
    await dlg.getByRole('button', { name: 'Rechazar' }).click()
    await expect(dlg).toHaveCount(0)
    await expect(proofCard(page)).toHaveCount(0)

    const [t] = await sql`
      select t.status, r.expires_at from tickets t join reservations r on r.id = t.reservation_id
      where t.raffle_id = ${raffle.id} and t.sign = 0 and t.number = ${n}`
    expect(t.status).toBe('reserved')
    expect(new Date(t.expires_at).getTime()).toBeGreaterThan(Date.now())

    await page.goto('/admin/comprobantes?estado=rejected')
    const rejected = proofCard(page)
    await expect(rejected).toHaveCount(1)
    await expect(rejected.getByText('El monto no coincide')).toBeVisible()
    await expect(rejected.getByText(pad(n), { exact: true })).toBeVisible()

    const v = await verifierCard(page, n)
    await expect(v.getByText('NO PAGADO')).toBeVisible()
  })
  test('APROBAR paga solo los boletos que se vieron, no los de un comprobante más nuevo', async ({ page, request }) => {
    test.setTimeout(90_000)
    await cleanup()
    const a = await reserveAndUpload(request)

    await page.goto('/admin/comprobantes')
    const card = proofCard(page)
    await expect(card).toHaveCount(1)
    await expect(card.getByText(pad(a), { exact: true })).toBeVisible()

    // Con la cola ya cargada, el mismo cliente aparta otro boleto y sube un segundo comprobante.
    const b = await reserveAndUpload(request)
    const [tb] = await sql`select status from tickets where raffle_id = ${raffle.id} and sign = 0 and number = ${b}`
    expect(tb.status).toBe('in_review')

    await card.getByRole('button', { name: 'APROBAR' }).click()
    const dlg = page.getByRole('dialog', { name: 'Aprobar comprobante' })
    await expect(dlg.getByRole('checkbox')).toHaveCount(1)
    await expect(dlg.getByRole('checkbox', { name: pad(a) })).toBeChecked()
    await dlg.getByRole('button', { name: 'Aprobar 1 boleto' }).click()
    await expect(dlg).toHaveCount(0)
    await expect(page.getByRole('status').filter({ hasText: 'Pago aprobado' })).toContainText('1 boleto pagado.')

    const rows = await sql`
      select number, status from tickets where raffle_id = ${raffle.id} and sign = 0 and number in (${a}, ${b})`
    const status = Object.fromEntries(rows.map((r) => [r.number as number, r.status as string]))
    expect(status).toEqual({ [a]: 'paid', [b]: 'in_review' })

    // El comprobante B sigue pendiente con su boleto en revisión.
    const pendingB = proofCard(page)
    await expect(pendingB).toHaveCount(1)
    await expect(pendingB.getByText(pad(b), { exact: true })).toBeVisible()
    await expect(pendingB.getByRole('button', { name: 'APROBAR' })).toBeEnabled()
  })
})

test.describe('seller', () => {
  test.use({ storageState: storageStatePath('seller') })

  test('el vendedor abre la cola (solo sus comprobantes, lo limita la RPC)', async ({ page }) => {
    await page.goto('/admin/comprobantes?estado=rejected&page=abc')
    await expect(page.getByRole('heading', { name: 'Comprobantes', level: 1 })).toBeVisible()
    await expect(page.getByText('Comprobantes de pago de tus clientes.')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Rechazados' })).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('alert').filter({ hasText: 'No se pudieron cargar' })).toHaveCount(0)
  })
})
