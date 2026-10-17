import path from 'node:path'
import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { storageStatePath, hydrated } from './admin-helpers'
import { demoTenantId, freeNumbers, serviceClient, sql } from './db'
import { withTestIp } from './test-ip'
import { formatPhone } from '../lib/domain/phone'

// Teléfono exclusivo de esta spec. La limpieza toca solo lo de este teléfono en el cliente demo: boletos,
// reservas, comprobantes (+ su audit_log), contacto, llaves de rate limit y los objetos de Storage bajo
// `<demo>/<D001>/8990006666/`.
const PHONE = '8990006666'
// IP propia por prueba (no el cubo compartido `unknown`); sus llaves de límite se borran al terminar cada prueba.
test.use(withTestIp('admin-proofs'))
// Capturas 390x844 solo con SHOTS=1.
const SHOTS = process.env.SHOTS === '1'
const SHOTS_DIR = path.join(__dirname, '..', '.superpowers', 'sdd', '2026-10-15-plan-3-panel')
const storage = serviceClient().storage.from('proofs')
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
  tenantId = await demoTenantId()
  const [t] = await sql`select allowed_states, settings->>'phone_format' as phone_format from tenants where id = ${tenantId}`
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
})

const freeNumber = async () => (await freeNumbers(raffle, 1))[0]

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
  await hydrated(page.getByRole('button', { name: 'BUSCAR' }))
  await page.getByLabel('Teléfono o número de boleto').fill(String(n))
  await page.getByRole('button', { name: 'BUSCAR' }).click()
  const card = page.getByRole('article', { name: `Boleto ${pad(n)}` })
  await expect(card).toBeVisible()
  return card
}

const proofCard = (page: Page) => page.getByRole('article', { name: `Comprobante de PRUEBA COMPROBANTE · ${phoneText}` })

test.describe('admin', () => {
  test.use({ storageState: storageStatePath('admin') })

  test('apartar + comprobante → Pendientes con miniatura → APROBAR (sin WhatsApp) → verificador PAGADO', async ({ page, request }) => {
    test.setTimeout(90_000)
    await cleanup()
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
    await expect(notice.getByRole('link')).toHaveCount(0)
    await expect(page.getByText('WHATSAPP: PAGO CONFIRMADO')).toHaveCount(0)
    await expect(proofCard(page)).toHaveCount(0)

    // Aprobados: la tarjeta queda pagada y sin enlace de WhatsApp.
    await page.goto('/admin/comprobantes?estado=approved')
    await expect(page.getByRole('link', { name: 'Aprobados' })).toHaveAttribute('aria-current', 'page')
    const approved = proofCard(page)
    await expect(approved.getByText('Pagado', { exact: true })).toBeVisible()
    await expect(approved.getByRole('link')).toHaveCount(0)

    const v = await verifierCard(page, n)
    await expect(v.getByText('PAGADO', { exact: true })).toBeVisible()
  })

  test('RECHAZAR con motivo → boletos vuelven a apartado sin vencimiento → verificador NO PAGADO', async ({ page, request }) => {
    test.setTimeout(90_000)
    await cleanup()
    const n = await reserveAndUpload(request)

    await page.goto('/admin/comprobantes?estado=pending')
    const card = proofCard(page)
    await expect(card).toHaveCount(1)
    await card.getByRole('button', { name: 'RECHAZAR' }).click()
    const dlg = page.getByRole('dialog', { name: 'Rechazar comprobante' })
    await expect(dlg.getByText(/vuelven a "apartado" sin límite de tiempo/)).toBeVisible()
    await expect(dlg.getByText('El participante verá este motivo en el verificador.', { exact: false })).toBeVisible()
    await dlg.getByRole('button', { name: 'Rechazar' }).click()
    // Motivo obligatorio: el formulario no se envía sin él.
    await expect(dlg).toBeVisible()
    expect(await dlg.getByLabel('Motivo').evaluate((e: HTMLTextAreaElement) => e.validity.valueMissing)).toBe(true)
    await dlg.getByLabel('Motivo').fill('El monto no coincide.')
    await dlg.getByRole('button', { name: 'Rechazar' }).click()
    await expect(dlg).toHaveCount(0)
    await expect(proofCard(page)).toHaveCount(0)

    const [t] = await sql`
      select t.status, r.expires_at from tickets t join reservations r on r.id = t.reservation_id
      where t.raffle_id = ${raffle.id} and t.sign = 0 and t.number = ${n}`
    expect(t.status).toBe('reserved')
    expect(t.expires_at).toBeNull()

    await page.goto('/admin/comprobantes?estado=rejected')
    const rejected = proofCard(page)
    await expect(rejected).toHaveCount(1)
    await expect(rejected.getByText('El monto no coincide.')).toBeVisible()
    await expect(rejected.getByText(pad(n), { exact: true })).toBeVisible()

    const v = await verifierCard(page, n)
    await expect(v.getByText('NO PAGADO')).toBeVisible()

    // Por teléfono: aviso rojo con el motivo (un punto final no se duplica) y cargador.
    await hydrated(page.getByRole('button', { name: 'BUSCAR' }))
    await page.getByLabel('Teléfono o número de boleto').fill(PHONE)
    await page.getByRole('button', { name: 'BUSCAR' }).click()
    await expect(page.getByRole('main').getByRole('alert')).toHaveText(
      'Tu comprobante fue rechazado: El monto no coincide. Sube uno nuevo para confirmar tu participación.',
    )
    // Sin boletos apartados (p. ej. el admin los liberó): ni aviso de rechazo ni cargador.
    await sql`delete from tickets where tenant_id = ${tenantId} and raffle_id = ${raffle.id} and sign = 0 and number = ${n}`
    await page.getByRole('button', { name: 'BUSCAR' }).click()
    await expect(page.getByText('No encontramos boletos con ese dato.', { exact: false })).toBeVisible()
    await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Subir comprobante de pago' })).toHaveCount(0)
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

  test('RECHAZAR con otro comprobante pendiente del mismo contacto: el diálogo avisa que se cerrará', async ({ page, request }) => {
    test.setTimeout(90_000)
    await cleanup()
    await reserveAndUpload(request)
    await reserveAndUpload(request)

    await page.goto('/admin/comprobantes?estado=pending')
    const cards = proofCard(page)
    await expect(cards).toHaveCount(2)
    // Ambos avisan del otro; solo el más antiguo sugiere revisar primero el más reciente.
    const hints: number[] = []
    for (const i of [0, 1]) {
      await cards.nth(i).getByRole('button', { name: 'RECHAZAR' }).click()
      const dlg = page.getByRole('dialog', { name: 'Rechazar comprobante' })
      await expect(dlg.getByRole('alert')).toContainText(
        'Este contacto tiene otro comprobante pendiente en D001: al rechazar este, también se cerrará',
      )
      hints.push(await dlg.getByText('Hay uno más reciente: conviene revisarlo primero.').count())
      await page.keyboard.press('Escape')
      await expect(dlg).toHaveCount(0)
    }
    expect(hints.sort()).toEqual([0, 1])

    // Rechazar uno cierra el otro (huérfano, 0027).
    await cards.first().getByRole('button', { name: 'RECHAZAR' }).click()
    const dlg = page.getByRole('dialog', { name: 'Rechazar comprobante' })
    await dlg.getByLabel('Motivo').fill('Duplicado.')
    await dlg.getByRole('button', { name: 'Rechazar' }).click()
    await expect(dlg).toHaveCount(0)
    await expect(proofCard(page)).toHaveCount(0)
    const st = await sql`select status from payment_proofs where tenant_id = ${tenantId} and raffle_id = ${raffle.id}
      and contact_id = (select id from contacts where tenant_id = ${tenantId} and phone = ${PHONE}) order by status`
    expect(st.map((r) => r.status)).toEqual(['closed', 'rejected'])
  })
})

test.describe('ciclo completo (390x844)', () => {
  test.use({ storageState: storageStatePath('admin'), viewport: { width: 390, height: 844 } })

  test('apartar → subir en la ventana → RECHAZAR con motivo → verificador muestra motivo y cargador → subir de nuevo → pendiente → APROBAR → PAGADO', async ({ page }) => {
    test.setTimeout(150_000)
    await cleanup()
    let waHits = 0
    await page.route('https://api.whatsapp.com/**', (r) => {
      waHits++
      return r.abort()
    })
    const n = await freeNumber()
    const file = { name: 'comprobante.jpg', mimeType: 'image/jpeg', buffer: jpeg }

    // 1. Apartar en la lista: la ventana muestra cuentas, plazo y cargador.
    await page.goto('/D001-lista')
    await hydrated(page.getByRole('button', { name: 'Buscar', exact: true }))
    await page.getByRole('textbox', { name: 'Buscar número' }).fill(pad(n))
    await page.getByRole('button', { name: 'Buscar', exact: true }).click()
    const hit = page.getByRole('list', { name: 'Resultados de búsqueda' }).getByRole('button', { name: pad(n), exact: true })
    await hit.click()
    await expect(hit).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('region', { name: 'Tu selección' }).getByRole('button', { name: 'APARTAR' }).click()
    const dlg = page.getByRole('dialog', { name: 'Apartar boletos' })
    await dlg.getByLabel('Teléfono').fill(PHONE)
    await dlg.getByLabel('Nombre').fill('Prueba')
    await dlg.getByLabel('Apellido').fill('Comprobante')
    await dlg.getByLabel('Estado').selectOption(state)
    const reserved = page.waitForResponse((r) => r.url().endsWith('/api/reserve') && r.request().method() === 'POST')
    await dlg.getByRole('button', { name: 'APARTAR' }).click()
    const body = await (await reserved).json()
    expect(body.next).toEqual({ kind: 'pay' })
    expect(JSON.stringify(body)).not.toContain('whatsapp')
    const pay = dlg.getByRole('region', { name: 'Paga y sube tu comprobante' })
    await expect(pay).toBeVisible()
    await expect(pay.getByText(/^Tienes .+ para subir tu comprobante\.$/)).toBeVisible()
    await expect(pay.getByRole('button', { name: /^Copiar / }).first()).toBeVisible()
    const uploader = pay.getByRole('region', { name: 'Subir comprobante de pago' })
    await uploader.getByLabel('Comprobante (imagen o PDF)').setInputFiles(file)
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS_DIR, 'task-10b-pagar.png') })
    const posted = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/api/proofs'))
    await uploader.getByRole('button', { name: 'SUBIR COMPROBANTE' }).click()
    // El teléfono va en el cuerpo (multipart), nunca en la URL.
    expect((await posted).url()).not.toContain(PHONE)
    await expect(dlg.getByText('Comprobante recibido, lo revisaremos pronto.')).toBeVisible({ timeout: 30_000 })
    await expect(dlg.getByRole('link', { name: 'IR AL VERIFICADOR' })).toHaveAttribute('href', '/D001-verificador')
    expect(page.url()).not.toContain(PHONE)
    const [t1] = await sql`select status from tickets where raffle_id = ${raffle.id} and sign = 0 and number = ${n}`
    expect(t1.status).toBe('in_review')

    // 2. El admin rechaza con motivo.
    await page.goto('/admin/comprobantes?estado=pending')
    const card = proofCard(page)
    await expect(card).toHaveCount(1)
    await card.getByRole('button', { name: 'RECHAZAR' }).click()
    const rej = page.getByRole('dialog', { name: 'Rechazar comprobante' })
    await rej.getByLabel('Motivo').fill('La imagen no se lee')
    await rej.getByRole('button', { name: 'Rechazar' }).click()
    await expect(rej).toHaveCount(0)

    // 3. Verificador por teléfono: aviso rojo con el motivo y cargador visible.
    await page.goto('/D001-verificador')
    await hydrated(page.getByRole('button', { name: 'BUSCAR' }))
    await page.getByLabel('Teléfono o número de boleto').fill(PHONE)
    await page.getByRole('button', { name: 'BUSCAR' }).click()
    const ticket = page.getByRole('article', { name: `Boleto ${pad(n)}` })
    await expect(ticket.getByText('NO PAGADO')).toBeVisible()
    await expect(page.getByRole('main').getByRole('alert')).toHaveText(
      'Tu comprobante fue rechazado: La imagen no se lee. Sube uno nuevo para confirmar tu participación.',
    )
    const again = page.getByRole('region', { name: 'Subir comprobante de pago' })
    await expect(again).toBeVisible()
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS_DIR, 'task-10b-rechazado.png') })

    // 4. Subir de nuevo → en revisión (aviso ámbar).
    await again.getByLabel('Comprobante (imagen o PDF)').setInputFiles(file)
    await again.getByRole('button', { name: 'SUBIR COMPROBANTE' }).click()
    await expect(page.getByText('Comprobante recibido, lo revisaremos pronto.')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('status').filter({ hasText: 'Tu comprobante está en revisión.' })).toBeVisible()
    await expect(ticket.getByText('EN REVISIÓN')).toBeVisible()
    await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0)

    // 5. Aparece pendiente en el panel → APROBAR → PAGADO en el verificador.
    await page.goto('/admin/comprobantes?estado=pending')
    await expect(proofCard(page)).toHaveCount(1)
    await proofCard(page).getByRole('button', { name: 'APROBAR' }).click()
    const ap = page.getByRole('dialog', { name: 'Aprobar comprobante' })
    await ap.getByRole('button', { name: 'Aprobar 1 boleto' }).click()
    await expect(ap).toHaveCount(0)
    const v = await verifierCard(page, n)
    await expect(v.getByText('PAGADO', { exact: true })).toBeVisible()
    expect(waHits).toBe(0)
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

    // Cuarta pestaña: comprobantes cerrados solos (sus boletos ya no estaban en revisión).
    await hydrated(page.getByRole('link', { name: 'Cerrados' }))
    await page.getByRole('link', { name: 'Cerrados' }).click()
    await expect(page).toHaveURL(/estado=closed/)
    await expect(page.getByRole('link', { name: 'Cerrados' })).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('alert').filter({ hasText: 'No se pudieron cargar' })).toHaveCount(0)
  })
})
