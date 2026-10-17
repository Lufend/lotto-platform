import path from 'node:path'
import { randomBytes, randomUUID } from 'node:crypto'
import { test, expect, type Locator, type Page } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import { clearProxyCache, continueLink, credentials, hasCredentials, PLATFORM_URL, submitLogin } from './admin-helpers'
import { deleteTestTenant, makeTestJpeg, runCleanup, serviceClient, withSql } from './platform-helpers'
import { clearIpLimits, testIp } from './test-ip'
import { formatPhone } from '../lib/domain/phone'

// Ciclo de plataforma de punta a punta sobre un cliente nuevo `e2e-<rand>` (host `e2e-<rand>.localhost`):
// superadmin crea el cliente → invitación de un administrador nuevo (`generateLink` en la prueba: no sale
// ningún correo) → el admin acepta en su sitio y define contraseña → crea una rifa → el público aparta y
// sube comprobante → el admin aprueba → ruleta entre pagados → registrar ganador → el inicio del cliente
// muestra el ganador enmascarado → el superadmin ve las métricas del cliente actualizadas.
// El alta usa al usuario E2E "outsider" (cuenta activa → solo membresía, sin correo) como primer admin.
// Limpieza total en `finally`: Storage del cliente, rate_limits, el cliente por id (cascada) y el usuario de Auth.
const SHOTS = process.env.SHOTS === '1'
const SHOTS_DIR = path.join(__dirname, '..', '.superpowers', 'sdd', '2026-10-16-plan-4-ruleta-ganadores-superadmin')

const RAND = randomBytes(3).toString('hex')
const SLUG = `e2e-${RAND}`
const DOMAIN = `${SLUG}.localhost`
const SITE = `http://${DOMAIN}:3000`
const NAME = `Rifas Ciclo ${RAND}`
const ADMIN_EMAIL = `e2e-${RAND}@example.test`
const CODE = 'C001'
const TITLE = 'Rifa ciclo de plataforma'
const PHONE = '8990007373'
const FIRST = 'PRUEBA'
const LAST = 'PLATAFORMA'
// Primera compilación de rutas en `next dev`.
const SLOW = { timeout: 45_000 }

const pad = (n: number) => String(n).padStart(3, '0')

/** Valor de una tarjeta de indicador (`data-testid="stat-<id>"`, ver TenantDetailView). */
function stat(region: Locator, id: string): Locator {
  return region.getByTestId(`stat-${id}`).getByTestId('stat-value')
}

/** Ejecuta `super_add_member` con la sesión del superadmin E2E (como lo hace la plataforma al invitar). */
async function addAdminAsSuper(tenantId: string, userId: string): Promise<void> {
  const sb = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { email, password } = credentials('super')
  const { error: signErr } = await sb.auth.signInWithPassword({ email, password })
  if (signErr) throw new Error(`login superadmin: ${signErr.code ?? signErr.status}`)
  try {
    const { error } = await sb.rpc('super_add_member', { p_tenant_id: tenantId, p_user_id: userId, p_role: 'admin' })
    if (error) throw new Error(`super_add_member: ${error.code ?? error.message}`)
  } finally {
    // Solo esta sesión: `global` cerraría también la del superadmin en el navegador (superCtx).
    await sb.auth.signOut({ scope: 'local' })
  }
}

async function definePassword(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Define tu contraseña' })).toBeVisible(SLOW)
  await expect(page.getByText(ADMIN_EMAIL)).toBeVisible()
  const password = `Prueba-${randomUUID()}`
  await page.getByLabel('Nueva contraseña').fill(password)
  await page.getByLabel('Confirmar contraseña').fill(password)
  await page.getByRole('button', { name: 'Guardar y entrar' }).click()
  await expect(page).toHaveURL(`${SITE}/admin`, SLOW)
  await expect(page.getByRole('heading', { name: 'Inicio', level: 1 })).toBeVisible(SLOW)
}

test('ciclo de plataforma: alta → invitación → rifa → apartado y pago → ruleta → ganador → métricas', async ({ browser }, info) => {
  test.skip(!hasCredentials('super') || !hasCredentials('outsider'), 'Sin usuarios E2E: ejecuta npm run e2e:users')
  test.setTimeout(300_000)
  const auth = serviceClient().auth.admin
  let tenantId: string | null = null
  let invitedUserId: string | null = null
  const jpeg = await makeTestJpeg(browser)
  const ip = (who: string) => ({ 'x-forwarded-for': testIp(`ciclo-plataforma-${who}`, info) })
  const superCtx = await browser.newContext({ baseURL: PLATFORM_URL, extraHTTPHeaders: ip('super') })
  const adminCtx = await browser.newContext({ baseURL: SITE, extraHTTPHeaders: ip('admin') })
  const publicCtx = await browser.newContext({ baseURL: SITE, extraHTTPHeaders: ip('public') })
  let failure: { error: unknown } | null = null
  try {
    // 1) Superadmin: alta del cliente.
    const sp = await superCtx.newPage()
    await sp.goto('/super/login?next=%2Fsuper%2Fclientes%2Fnuevo')
    await submitLogin(sp, credentials('super').email, credentials('super').password)
    await expect(sp).toHaveURL(`${PLATFORM_URL}/super/clientes/nuevo`, SLOW)
    await sp.getByLabel('Nombre').fill(NAME)
    await sp.getByLabel('Identificador').fill(SLUG)
    await sp.getByLabel('Dominio').fill(DOMAIN)
    await sp.getByLabel('Correo del administrador').fill(credentials('outsider').email)
    await sp.getByRole('button', { name: 'Crear cliente' }).click()
    await expect(sp.getByRole('status')).toContainText(`Cliente creado: ${NAME}`, SLOW)
    await expect(sp.getByTestId('accept-url')).toHaveText(`${SITE}/admin/aceptar`)
    tenantId = await withSql(async (sql) => {
      const [t] = await sql<{ id: string }[]>`select id from tenants where slug = ${SLUG}`
      return t.id
    })

    // 2) Invitación de un administrador nuevo: `generateLink` crea la cuenta pendiente y devuelve el enlace
    //    sin enviar correo; el superadmin le da acceso con `super_add_member` (su RPC, con su sesión).
    const { data: link, error } = await auth.generateLink({ type: 'invite', email: ADMIN_EMAIL })
    if (error || !link.user) throw new Error(`generateLink: ${error?.code}`)
    invitedUserId = link.user.id
    await addAdminAsSuper(tenantId, invitedUserId)
    const [m] = await withSql((sql) => sql`select role from members where user_id = ${invitedUserId} and tenant_id = ${tenantId}`)
    expect(m?.role).toBe('admin')

    // 3) El admin abre el enlace en el sitio del cliente y define su contraseña.
    const ap = await adminCtx.newPage()
    await ap.goto(`/admin/aceptar?token_hash=${encodeURIComponent(link.properties.hashed_token)}&type=invite`)
    await continueLink(ap)
    await expect(ap).toHaveURL(`${SITE}/admin/aceptar`, SLOW)
    await definePassword(ap)

    // 4) Crea una rifa a la venta (100 boletos, $59 por boleto).
    await ap.goto('/admin/rifas/nueva')
    await expect(ap.getByRole('heading', { name: 'Nueva rifa', level: 1 })).toBeVisible(SLOW)
    await ap.getByLabel('Código').fill(CODE)
    await ap.getByLabel('Nombre').fill('Rifa ciclo')
    await ap.getByLabel('Título').fill(TITLE)
    await ap.getByLabel('Total de boletos').fill('100')
    await ap.getByLabel('Dígitos').fill('3')
    await ap.getByLabel('A la venta').check()
    await ap.getByRole('tab', { name: 'Precios' }).click()
    await ap.getByLabel('Cantidad del paquete 1').fill('1')
    await ap.getByLabel('Total del paquete 1').fill('59')
    await ap.getByRole('button', { name: 'Crear rifa' }).click()
    await expect(ap).toHaveURL(/\/admin\/rifas\/[0-9a-f-]{36}\?creada=1/, SLOW)
    await clearProxyCache() // rifa recién publicada: sin esperar el refresco del proxy

    // 5) Público: maquinita 1 número → APARTAR → sube comprobante en la ventana.
    const pub = await publicCtx.newPage()
    await pub.goto(`/${CODE}-lista`)
    await expect(pub.getByRole('heading', { name: TITLE })).toBeVisible(SLOW)
    await pub.getByRole('button', { name: 'MAQUINITA DE LA SUERTE' }).click()
    await pub.getByRole('button', { name: '1', exact: true }).click()
    await pub.getByRole('button', { name: 'GIRAR' }).click()
    const bar = pub.getByRole('region', { name: 'Tu selección' })
    await expect(bar.getByText('1 BOLETO POR $59')).toBeVisible()
    const chip = bar.getByRole('button', { name: /^Quitar \d{3}$/ })
    const number = Number((await chip.getAttribute('aria-label'))!.replace('Quitar ', ''))
    await bar.getByRole('button', { name: 'APARTAR' }).click()
    const dlg = pub.getByRole('dialog', { name: 'Apartar boletos' })
    await dlg.getByLabel('Teléfono').fill(PHONE)
    await dlg.getByLabel('Nombre').fill(FIRST)
    await dlg.getByLabel('Apellido').fill(LAST)
    await dlg.getByLabel('Estado').selectOption('JALISCO')
    await dlg.getByRole('button', { name: 'APARTAR' }).click()
    const pay = dlg.getByRole('region', { name: 'Paga y sube tu comprobante' })
    await expect(pay).toBeVisible(SLOW)
    await pay
      .getByRole('region', { name: 'Subir comprobante de pago' })
      .getByLabel('Comprobante (imagen o PDF)')
      .setInputFiles({ name: 'comprobante.jpg', mimeType: 'image/jpeg', buffer: jpeg })
    await pay.getByRole('button', { name: 'SUBIR COMPROBANTE' }).click()
    await expect(dlg.getByText('Comprobante recibido, lo revisaremos pronto.')).toBeVisible(SLOW)

    // 6) Admin aprueba el comprobante.
    const phoneText = formatPhone(PHONE, 'north')
    await ap.goto('/admin/comprobantes')
    await expect(ap.getByRole('heading', { name: 'Comprobantes', level: 1 })).toBeVisible(SLOW)
    const card = ap.getByRole('article', { name: `Comprobante de ${FIRST} ${LAST} · ${phoneText}` })
    await expect(card).toHaveCount(1)
    await card.getByRole('button', { name: 'APROBAR' }).click()
    const approve = ap.getByRole('dialog', { name: 'Aprobar comprobante' })
    await expect(approve.getByRole('checkbox', { name: pad(number) })).toBeChecked()
    await approve.getByRole('button', { name: 'Aprobar 1 boleto' }).click()
    await expect(approve).toHaveCount(0)
    await expect(ap.getByRole('status').filter({ hasText: 'Pago aprobado' })).toBeVisible()

    // 7) Ruleta: el único boleto pagado es el resultado; se registra como ganador.
    await ap.goto(`/admin/ruleta?rifa=${CODE}`)
    await expect(ap.getByRole('heading', { name: 'Ruleta y ganadores', level: 1 })).toBeVisible(SLOW)
    await ap.getByRole('button', { name: 'GIRAR' }).click()
    const result = ap.getByRole('region', { name: 'Resultado del giro' })
    await expect(result).toBeVisible({ timeout: 15_000 })
    await expect(result.getByText(pad(number), { exact: true })).toBeVisible()
    await expect(result.getByText(`${FIRST} ${LAST}`, { exact: true })).toBeVisible()
    await expect(result.getByText(new RegExp(PHONE.split('').join('\\D*')))).toBeVisible()
    await result.getByRole('button', { name: 'Registrar como ganador' }).click()
    const masked = await withSql(async (sql) => {
      const [m] = await sql<{ v: string }[]>`select btrim(mask_name(${FIRST}) || ' ' || mask_name(${LAST})) as v`
      return m.v
    })
    const current = ap.getByRole('region', { name: 'Ganador actual' })
    await expect(current.getByText(pad(number), { exact: true })).toBeVisible()
    await expect(current).toContainText(masked)

    // 8) Inicio del cliente: GANADORES con el número y el nombre enmascarado (nunca el completo ni el teléfono).
    await pub.goto('/')
    const winners = pub.getByRole('region', { name: 'GANADORES' })
    await expect(winners).toBeVisible(SLOW)
    const winnerCard = winners.getByRole('listitem', { name: `Ganador de ${TITLE}` })
    await expect(winnerCard.getByText(pad(number), { exact: true })).toBeVisible()
    await expect(winnerCard.getByText(masked, { exact: true })).toBeVisible()
    await expect(winners).not.toContainText(FIRST)
    await expect(winners).not.toContainText(LAST)
    await expect(winners).not.toContainText(PHONE)
    if (SHOTS) {
      await winners.scrollIntoViewIfNeeded()
      await pub.screenshot({ path: path.join(SHOTS_DIR, 'task-7-ganador-inicio-1280.png') })
    }

    // 9) Superadmin: métricas del cliente actualizadas y el admin invitado como miembro.
    await sp.goto(`/super/clientes/${tenantId}`)
    await expect(sp.getByRole('heading', { name: NAME, level: 1 })).toBeVisible(SLOW)
    const metrics = sp.getByRole('region', { name: 'Métricas' })
    await expect(stat(metrics, 'raffles')).toHaveText('1')
    await expect(stat(metrics, 'paid')).toHaveText('1')
    await expect(stat(metrics, 'reserved')).toHaveText('0')
    await expect(stat(metrics, 'pending-proofs')).toHaveText('0')
    await expect(stat(metrics, 'confirmed')).toHaveText('$59')
    await expect(sp.getByRole('row').filter({ hasText: ADMIN_EMAIL })).toContainText('Administrador')
    if (SHOTS) await sp.screenshot({ path: path.join(SHOTS_DIR, 'task-7-metricas-cliente-1280.png'), fullPage: true })

    await withSql(async (sql) => {
      const [r] = await sql`select winner_ticket, winner_name from raffles where tenant_id = ${tenantId} and code = ${CODE}`
      expect(r).toMatchObject({ winner_ticket: pad(number), winner_name: masked })
      const [k] = await sql`select status from tickets where tenant_id = ${tenantId} and number = ${number}`
      expect(k.status).toBe('paid')
    })
  } catch (error) {
    failure = { error }
  } finally {
    // Cada paso por separado (un fallo no salta los demás); el error de la prueba tiene prioridad.
    await runCleanup(
      'ciclo-plataforma',
      [
        ['cerrar contexto superadmin', () => superCtx.close()],
        ['cerrar contexto admin', () => adminCtx.close()],
        ['cerrar contexto público', () => publicCtx.close()],
        [
          'buscar cliente por slug',
          async () => {
            if (tenantId) return
            tenantId = await withSql(async (sql) => {
              const [t] = await sql<{ id: string }[]>`select id from tenants where slug = ${SLUG}`
              return t?.id ?? null
            })
          },
        ],
        ['borrar cliente de prueba', async () => {
          if (tenantId) await deleteTestTenant(tenantId)
        }],
        ['borrar rate_limits de las IP de prueba', () => Promise.all(['super', 'admin', 'public'].map((w) => clearIpLimits(ip(w)['x-forwarded-for'])))],
        [
          'borrar usuario de Auth',
          async () => {
            if (!invitedUserId) return
            const { error } = await auth.deleteUser(invitedUserId)
            if (error) throw Object.assign(new Error('deleteUser'), { code: error.code ?? error.name })
          },
        ],
      ],
      failure,
    )
  }
})
