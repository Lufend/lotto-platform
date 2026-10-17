import { test, expect, type Page } from '@playwright/test'
import { storageStatePath, hydrated } from './admin-helpers'
import { demoTenantId, freeNumbers, sql } from './db'
import { withTestIp } from './test-ip'
import { formatPhone } from '../lib/domain/phone'
import { MESSAGES } from '../lib/domain/messages'

// Teléfono exclusivo de esta spec. La limpieza borra solo lo de este teléfono en el cliente demo (boletos,
// reservas, contacto, llaves de rate limit) y el audit_log del contacto.
const PHONE = '8990008888'
test.describe.configure({ mode: 'serial' })
test.use(withTestIp('admin-contacts'))

let tenantId = ''
let raffle: { id: string; start_from: number; total_tickets: number; digits: number }
let phoneText = ''
let state = 'TAMAULIPAS'
let n = 0

const pad = (v: number) => String(v).padStart(raffle.digits, '0')

async function cleanup() {
  const ids = (await sql`select id::text from contacts where tenant_id = ${tenantId} and phone = ${PHONE}`).map((c) => c.id as string)
  if (ids.length) {
    await sql`delete from audit_log where tenant_id = ${tenantId} and entity = 'contact' and entity_id = any(${ids})`
    await sql`delete from payment_proofs where tenant_id = ${tenantId} and contact_id = any(${ids})`
    await sql`delete from tickets where tenant_id = ${tenantId} and contact_id = any(${ids})`
    await sql`delete from reservations where tenant_id = ${tenantId} and contact_id = any(${ids})`
    await sql`delete from contacts where tenant_id = ${tenantId} and id = any(${ids})`
  }
  await sql`delete from rate_limits where key = ${`reserve:phone:${tenantId}:${PHONE}`}`
}

test.beforeAll(async () => {
  tenantId = await demoTenantId()
  const [t] = await sql`select allowed_states, settings->>'phone_format' as phone_format from tenants where id = ${tenantId}`
  if (t.allowed_states?.length) state = t.allowed_states[0]
  phoneText = formatPhone(PHONE, t.phone_format === 'center' ? 'center' : 'north')
  const [r] = await sql`select id, start_from, total_tickets, digits from raffles where tenant_id = ${tenantId} and code = 'D001'`
  raffle = r as typeof raffle
  await cleanup()
})

test.afterAll(async () => {
  await cleanup()
})

const freeNumber = async () => (await freeNumbers(raffle, 1))[0]

/** Intenta apartar en el sitio público y devuelve el diálogo. */
async function tryReserve(page: Page, num: number) {
  await page.goto('/D001-lista')
  await hydrated(page.getByRole('button', { name: 'Buscar', exact: true }))
  await page.getByRole('textbox', { name: 'Buscar número' }).fill(pad(num))
  await page.getByRole('button', { name: 'Buscar', exact: true }).click()
  await page.getByRole('list', { name: 'Resultados de búsqueda' }).getByRole('button', { name: pad(num), exact: true }).click()
  await page.getByRole('region', { name: 'Tu selección' }).getByRole('button', { name: 'APARTAR' }).click()
  const d = page.getByRole('dialog', { name: 'Apartar boletos' })
  await d.getByLabel('Teléfono').fill(PHONE)
  await d.getByLabel('Nombre').fill('Prueba')
  await d.getByLabel('Apellido').fill('Participante')
  await d.getByLabel('Estado').selectOption(state)
  await d.getByRole('button', { name: 'APARTAR' }).click()
  return d
}

test.describe('admin', () => {
  test.use({ storageState: storageStatePath('admin') })

  test('buscar → detalle con historial → editar → bloquear (sitio público lo rechaza) → desbloquear', async ({ page, request }) => {
    test.setTimeout(120_000)
    n = await freeNumber()
    const res = await request.post('/api/reserve', {
      data: {
        raffleId: raffle.id, phone: PHONE, name: 'Prueba', lastName: 'Participante', state,
        numbers: [n], sign: null, source: null, idempotencyKey: crypto.randomUUID(),
      },
    })
    expect(res.status()).toBe(200)

    // Lista: búsqueda por teléfono (exacta) y por nombre.
    await page.goto('/admin/participantes')
    await expect(page.getByRole('heading', { name: 'Participantes', level: 1 })).toBeVisible()
    await hydrated(page.getByRole('button', { name: 'Buscar' }))
    await page.getByRole('searchbox', { name: 'Buscar participante' }).fill(PHONE)
    await page.getByRole('button', { name: 'Buscar' }).click()
    await expect(page).toHaveURL(/q=8990008888/)
    const row = page.getByRole('row').filter({ hasText: phoneText })
    await expect(row).toHaveCount(1)
    await expect(row).toContainText('PRUEBA PARTICIPANTE')
    await expect(row.getByRole('cell').last()).toHaveText('1')
    await page.goto('/admin/participantes?q=participante')
    await expect(page.getByRole('row').filter({ hasText: phoneText })).toHaveCount(1)
    // Nombre completo: cada palabra en nombre o apellido (AND); los comodines de ILIKE son literales.
    await page.goto(`/admin/participantes?q=${encodeURIComponent('prueba participante')}`)
    await expect(page.getByRole('row').filter({ hasText: phoneText })).toHaveCount(1)
    await page.goto(`/admin/participantes?q=${encodeURIComponent('participante prueba')}`)
    await expect(page.getByRole('row').filter({ hasText: phoneText })).toHaveCount(1)
    await page.goto(`/admin/participantes?q=${encodeURIComponent('prueba zzzinexistente')}`)
    await expect(page.getByRole('row').filter({ hasText: phoneText })).toHaveCount(0)
    for (const q of ['pru_ba', 'pru%ba participante', '%', '_']) {
      await page.goto(`/admin/participantes?q=${encodeURIComponent(q)}`)
      await expect(page.getByRole('heading', { name: 'Participantes', level: 1 })).toBeVisible()
      await expect(page.getByRole('row').filter({ hasText: phoneText })).toHaveCount(0)
    }
    await page.goto(`/admin/participantes?q=${PHONE}`)
    await page.getByRole('link', { name: phoneText }).click()

    // Detalle + historial.
    await expect(page).toHaveURL(new RegExp(`/admin/participantes/${PHONE}$`))
    await expect(page.getByRole('heading', { name: phoneText, level: 1 })).toBeVisible()
    const hist = page.getByRole('region', { name: 'Historial' })
    await expect(hist.getByRole('article', { name: 'Rifa D001' }).getByText(pad(n), { exact: true })).toBeVisible()
    await expect(hist.getByText('Apartado', { exact: true }).first()).toBeVisible()

    // Editar.
    const form = page.getByRole('form', { name: 'Datos del participante' })
    await form.getByLabel('Nombre').fill('Prueba Editada')
    await form.getByRole('button', { name: 'Guardar' }).click()
    await expect(page.getByText('Datos guardados.')).toBeVisible()
    const [c1] = await sql`select name from contacts where tenant_id = ${tenantId} and phone = ${PHONE}`
    expect(c1.name).toBe('PRUEBA EDITADA')

    // Búsqueda sin acentos (`search_name` con unaccent, 0031): "perez" encuentra a PÉREZ, y "pérez" también.
    await form.getByLabel('Nombre').fill('Prueba Pérez')
    await form.getByRole('button', { name: 'Guardar' }).click()
    await expect
      .poll(async () => (await sql`select name from contacts where tenant_id = ${tenantId} and phone = ${PHONE}`)[0]?.name)
      .toBe('PRUEBA PÉREZ')
    for (const q of ['perez', 'PÉREZ', 'prueba perez participante']) {
      await page.goto(`/admin/participantes?q=${encodeURIComponent(q)}`)
      await expect(page.getByRole('row').filter({ hasText: phoneText }), q).toHaveCount(1)
    }
    await page.goto(`/admin/participantes/${PHONE}`)
    await expect(page.getByRole('heading', { name: phoneText, level: 1 })).toBeVisible()

    // Bloquear (con confirmación).
    await page.getByRole('button', { name: 'Bloquear', exact: true }).click()
    const dlg = page.getByRole('dialog', { name: 'Bloquear participante' })
    await dlg.getByRole('button', { name: 'Sí, bloquear' }).click()
    await expect(dlg).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Desbloquear', exact: true })).toBeVisible()
    await expect(form.getByText('Bloqueado', { exact: true })).toBeVisible()

    // Sitio público: el modal muestra el mensaje de bloqueo.
    const pub = await page.context().newPage()
    const d = await tryReserve(pub, await freeNumber())
    await expect(d.getByText(MESSAGES.blocked).first()).toBeVisible()
    await pub.close()

    // Lista: insignia de bloqueado.
    await page.goto(`/admin/participantes?q=${PHONE}`)
    await expect(page.getByRole('row').filter({ hasText: phoneText })).toContainText('Bloqueado')

    // Desbloquear.
    await page.getByRole('link', { name: phoneText }).click()
    await page.getByRole('button', { name: 'Desbloquear', exact: true }).click()
    const dlg2 = page.getByRole('dialog', { name: 'Desbloquear participante' })
    await dlg2.getByRole('button', { name: 'Sí, desbloquear' }).click()
    await expect(dlg2).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Bloquear', exact: true })).toBeVisible()
    const [c2] = await sql`select blocked from contacts where tenant_id = ${tenantId} and phone = ${PHONE}`
    expect(c2.blocked).toBe(false)

    if (process.env.SHOTS === '1') {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.screenshot({ path: '.superpowers/sdd/2026-10-15-plan-3-panel/task-9-participante.png' })
    }
  })

  test('teléfono inválido o inexistente → 404', async ({ page }) => {
    // Por el streaming, un notFound() dentro de la página responde 200 con noindex (soft 404): se verifica el contenido.
    for (const p of ['123', '8990000000']) {
      await page.goto(`/admin/participantes/${p}`)
      await expect(page.getByRole('heading', { name: 'Página no encontrada' })).toBeVisible()
      await expect(page.getByRole('form', { name: 'Datos del participante' })).toHaveCount(0)
    }
  })
})

test.describe('seller', () => {
  test.use({ storageState: storageStatePath('seller') })

  test('el vendedor es enviado a denegado', async ({ page }) => {
    await page.goto('/admin/participantes')
    await expect(page).toHaveURL(/\/admin\/denegado/)
    await page.goto(`/admin/participantes/${PHONE}`)
    await expect(page).toHaveURL(/\/admin\/denegado/)
  })
})
