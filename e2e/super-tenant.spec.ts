import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { credentials, hasCredentials, PLATFORM_URL, PROXY_CACHE_LOCK, submitLogin } from './admin-helpers'
import { lockResource, unlockResource } from './phone-lock'
import { withSql } from './db'
import { clearIpLimits, testIp, withTestIp } from './test-ip'

// Detalle de cliente (superadmin) sobre un cliente creado aquí por SQL: `e2e6-<rand>` (host
// `e2e6-<rand>.localhost`), rifa T001 con un boleto apartado y el usuario E2E "outsider" como administrador.
// Dominios (agregar / verificar sin Vercel / hacer principal y regresar / no quitar el principal / quitar) →
// suspender → su admin no puede marcar pagado ni invitar ("Este sitio está suspendido") → el sitio muestra
// "Sitio en mantenimiento" → activar → su admin ya marca pagado.
// La caché del resolver (60 s, en el proxy) se vacía con la ruta de desarrollo POST /__dev/tenant-cache.
// Limpieza: solo este cliente, por id (cascada: dominios, rifa, boletos, membresía, auditoría), en `finally`.
const SHOTS = process.env.SHOTS === '1'
const SHOTS_DIR = path.join(__dirname, '..', '.superpowers', 'sdd', '2026-10-16-plan-4-ruleta-ganadores-superadmin')

const RAND = randomBytes(3).toString('hex')
const SLUG = `e2e6-${RAND}`
const SITE = `http://${SLUG}.localhost:3000`
const NAME = `Rifas Detalle ${RAND}`
const EXTRA = `alt-${RAND}.e2e.test`
const NUMBER = 7
const SUSPENDED = 'Este sitio está suspendido'
// Primera compilación de rutas en `next dev`.
const SLOW = { timeout: 45_000 }

test.use(withTestIp('super-tenant'))

/** Cliente de prueba con rifa T001 (100 boletos, 3 dígitos), el boleto 007 apartado y el outsider como admin. */
async function createTestTenant(): Promise<string> {
  return withSql(async (sql) => {
    const [u] = await sql<{ id: string }[]>`select id from auth.users where lower(email) = lower(${credentials('outsider').email})`
    if (!u) throw new Error('Falta el usuario E2E outsider: ejecuta npm run e2e:users')
    return sql.begin(async (tx) => {
      const [t] = await tx<{ id: string }[]>`insert into tenants(slug, name) values (${SLUG}, ${NAME}) returning id`
      await tx`insert into tenant_domains(tenant_id, domain, is_primary) values (${t.id}, ${SLUG + '.localhost'}, true)`
      const [r] = await tx<{ id: string }[]>`insert into raffles(tenant_id, code, name, title, total_tickets, digits, start_from,
          date_mode, is_active, is_ready_for_sale, opportunity_type, reservation_minutes)
        values (${t.id}, 'T001', 'T001', 'Rifa de prueba', 100, 3, 1, 'SOLD_OUT', true, true, 'direct', 60) returning id`
      await tx`insert into raffle_price_packages(tenant_id, raffle_id, qty, total) values (${t.id}, ${r.id}, 1, 50)`
      const [c] = await tx<{ id: string }[]>`insert into contacts(tenant_id, phone, name, last_name, state)
        values (${t.id}, '8990006666', 'PRUEBA', 'DETALLE', 'JALISCO') returning id`
      const [res] = await tx<{ id: string }[]>`insert into reservations(tenant_id, raffle_id, contact_id, idempotency_key)
        values (${t.id}, ${r.id}, ${c.id}, gen_random_uuid()) returning id`
      await tx`insert into tickets(raffle_id, sign, number, tenant_id, reservation_id, contact_id, status)
        values (${r.id}, 0, ${NUMBER}, ${t.id}, ${res.id}, ${c.id}, 'reserved')`
      await tx`insert into members(user_id, tenant_id, role) values (${u.id}, ${t.id}, 'admin')`
      return t.id
    })
  })
}

async function deleteTestTenant(id: string | null) {
  await withSql(async (sql) => {
    if (id) await sql`delete from tenants where id = ${id}`
    // Por si falló antes de tener el id: solo el slug aleatorio de esta corrida.
    const rows = await sql<{ id: string }[]>`select id from tenants where slug = ${SLUG}`
    for (const r of rows) await sql`delete from tenants where id = ${r.id}`
  })
}

/** Vacía la caché del resolver de clientes (ruta solo de desarrollo, atendida por el proxy). */
async function clearResolverCache(request: APIRequestContext) {
  const res = await request.post(`${SITE}/__dev/tenant-cache`)
  expect(res.status()).toBe(204)
}

async function confirmIn(page: Page, title: string, button: string) {
  const dlg = page.getByRole('dialog', { name: title })
  await dlg.getByRole('button', { name: button }).click()
  return dlg
}

test('superadmin: dominios, suspender (sitio en mantenimiento, el admin no puede escribir) y activar', async ({ browser, request }, info) => {
  test.skip(!hasCredentials('super') || !hasCredentials('outsider'), 'Sin usuarios E2E: ejecuta npm run e2e:users')
  test.setTimeout(150_000)
  let tenantId: string | null = null
  let proxyLocked = false
  const ips = [testIp('super-tenant-super', info), testIp('super-tenant-admin', info)]
  const superCtx = await browser.newContext({ baseURL: PLATFORM_URL, extraHTTPHeaders: { 'x-forwarded-for': ips[0] } })
  const adminCtx = await browser.newContext({ baseURL: SITE, extraHTTPHeaders: { 'x-forwarded-for': ips[1] } })
  try {
    tenantId = await createTestTenant()

    // Superadmin → detalle desde la lista.
    const sp = await superCtx.newPage()
    await sp.goto('/super/login?next=%2Fsuper%2Fclientes')
    await submitLogin(sp, credentials('super').email, credentials('super').password)
    await expect(sp).toHaveURL(`${PLATFORM_URL}/super/clientes`, SLOW)
    await sp.getByRole('searchbox', { name: 'Buscar cliente' }).fill(SLUG)
    await sp.getByRole('button', { name: 'Buscar' }).click()
    await sp.locator(`tr[data-slug="${SLUG}"]`).getByRole('link', { name: NAME }).click()
    await expect(sp).toHaveURL(`${PLATFORM_URL}/super/clientes/${tenantId}`, SLOW)
    await expect(sp.getByRole('heading', { name: NAME, level: 1 })).toBeVisible(SLOW)
    await expect(sp.getByTestId('tenant-status')).toHaveText('Activo')
    const metrics = sp.getByRole('region', { name: 'Métricas' })
    await expect(metrics.getByText('Boletos apartados')).toBeVisible()
    await expect(sp.getByRole('link', { name: 'Abrir sitio' })).toHaveAttribute('href', `${SITE}/`)
    await expect(sp.getByRole('link', { name: 'Abrir panel' })).toHaveAttribute('href', `${SITE}/admin`)
    await expect(sp.getByRole('row').filter({ hasText: credentials('outsider').email })).toContainText('Administrador')

    // Agregar dominio → aparece (normalizado, sin verificar); Vercel `skipped` en dev.
    await sp.getByLabel('Nuevo dominio').fill(`https://WWW.${EXTRA.toUpperCase()}/`)
    await sp.getByRole('button', { name: 'Agregar dominio' }).click()
    const extraRow = sp.getByTestId(`domain-${EXTRA}`)
    await expect(extraRow).toBeVisible(SLOW)
    await expect(extraRow).toContainText('Sin verificar')
    await expect(sp.getByText(/Vercel no está configurado en este entorno/).first()).toBeVisible()
    await withSql(async (sql) => {
      const doms = await sql`select domain, is_primary from tenant_domains where tenant_id = ${tenantId} order by domain`
      expect(doms.map((d) => [d.domain, d.is_primary])).toEqual([
        [EXTRA, false],
        [`${SLUG}.localhost`, true],
      ])
    })
    // Repetido → error del campo.
    await sp.getByLabel('Nuevo dominio').fill(EXTRA)
    await sp.getByRole('button', { name: 'Agregar dominio' }).click()
    await expect(sp.getByText('Ese dominio ya está registrado o no es válido.')).toBeVisible()
    await sp.getByLabel('Nuevo dominio').fill('')

    // Verificar (verifyDomain): sin Vercel en dev no se puede comprobar y el dominio sigue sin verificar.
    await sp.getByRole('button', { name: `Verificar ${EXTRA}` }).click()
    await expect(sp.getByText('Vercel no está configurado en este entorno (sin VERCEL_API_TOKEN); no se puede comprobar.')).toBeVisible()
    await expect(extraRow).toContainText('Sin verificar')
    const primaries = () =>
      withSql(async (sql) => (await sql`select domain from tenant_domains where tenant_id = ${tenantId} and is_primary`).map((d) => d.domain))
    // Hacer principal (setPrimaryDomain): el extra pasa a ser el único principal; luego se regresa al de desarrollo.
    // Se comprueba en la BD y en la fila (insignia "Principal"); los avisos (toasts) se apilan y caducan.
    await sp.getByRole('button', { name: `Hacer principal ${EXTRA}` }).click()
    await expect.poll(primaries).toEqual([EXTRA])
    await expect(extraRow).toContainText('Principal')
    await sp.getByRole('button', { name: `Hacer principal ${SLUG}.localhost` }).click()
    await expect.poll(primaries).toEqual([`${SLUG}.localhost`])
    await expect(extraRow).not.toContainText('Principal')

    // El principal no se puede quitar (mensaje claro); el extra sí.
    await sp.getByRole('button', { name: `Quitar ${SLUG}.localhost` }).click()
    const dlg = await confirmIn(sp, 'Quitar dominio', 'Quitar')
    await expect(dlg.getByRole('alert')).toHaveText('No se puede quitar el dominio principal: primero marca otro como principal.')
    await dlg.getByRole('button', { name: 'Cancelar' }).click()
    await sp.getByRole('button', { name: `Quitar ${EXTRA}` }).click()
    await confirmIn(sp, 'Quitar dominio', 'Quitar')
    await expect(extraRow).toHaveCount(0)
    if (SHOTS) await sp.screenshot({ path: path.join(SHOTS_DIR, 'task-6-detalle-1280.png'), fullPage: true })

    // Admin del cliente (outsider): inicia sesión en su sitio y deja listas dos escrituras.
    const ap = await adminCtx.newPage()
    await ap.goto('/admin/login?next=%2Fadmin%2Fboletos%3Frifa%3DT001')
    await submitLogin(ap, credentials('outsider').email, credentials('outsider').password)
    await expect(ap).toHaveURL(`${SITE}/admin/boletos?rifa=T001`, SLOW)
    const users = await adminCtx.newPage()
    await users.goto('/admin/configuracion/usuarios')
    await expect(users.getByRole('heading', { name: 'Invitar usuario' })).toBeVisible(SLOW)
    // Caché del resolver recién llenada como "activo": la ventana de ≤ 60 s en que el proxy aún deja pasar.
    // Con el candado `proxy-cache` ninguna otra spec vacía la caché (global) hasta probar las dos escrituras.
    await lockResource(PROXY_CACHE_LOCK)
    proxyLocked = true
    await clearResolverCache(request)
    await ap.reload()
    await ap.getByRole('checkbox', { name: 'Seleccionar 007' }).check()
    await ap.getByRole('toolbar', { name: 'Acciones con la selección' }).getByRole('button', { name: 'Marcar pagado' }).click()
    await users.getByLabel('Correo').fill(credentials('outsider').email)

    // Suspender (con confirmación, botón rojo) → aviso de 60 s.
    await sp.getByRole('button', { name: 'Suspender' }).click()
    await expect(sp.getByRole('dialog', { name: 'Suspender cliente' }).getByRole('button', { name: 'Suspender' })).toHaveAttribute(
      'data-variant',
      'destructive',
    )
    await confirmIn(sp, 'Suspender cliente', 'Suspender')
    await expect(sp.getByTestId('status-notice')).toHaveText('Cliente suspendido; el sitio puede tardar hasta 60 s en reflejarlo.')
    await expect(sp.getByTestId('tenant-status')).toHaveText('Suspendido')
    await expect(sp.getByRole('button', { name: 'Activar' })).toBeVisible()

    // Su admin no puede marcar pagado (SQL: tenant_suspended) ni invitar (service role: suspendedWriteError).
    await ap.getByRole('dialog').getByRole('button', { name: 'Confirmar pago' }).click()
    await expect(ap.getByText(SUSPENDED).first()).toBeVisible()
    await users.getByRole('button', { name: 'Invitar' }).click()
    await expect(users.getByText(SUSPENDED).first()).toBeVisible()
    unlockResource(PROXY_CACHE_LOCK)
    proxyLocked = false
    await withSql(async (sql) => {
      const [k] = await sql`select status from tickets where tenant_id = ${tenantId} and number = ${NUMBER}`
      expect(k.status).toBe('reserved')
      const [t] = await sql`select status from tenants where id = ${tenantId}`
      expect(t.status).toBe('suspended')
    })

    // Sin esperar el TTL: el sitio muestra "Sitio en mantenimiento".
    await clearResolverCache(request)
    const site = await adminCtx.newPage()
    await site.goto('/')
    await expect(site.getByRole('heading', { name: 'Sitio en mantenimiento' })).toBeVisible(SLOW)
    if (SHOTS) await site.screenshot({ path: path.join(SHOTS_DIR, 'task-6-mantenimiento-1280.png') })

    // Activar → el sitio vuelve.
    await sp.getByRole('button', { name: 'Activar' }).click()
    // Activar no es destructivo: el botón de confirmar no es rojo.
    await expect(sp.getByRole('dialog', { name: 'Activar cliente' }).getByRole('button', { name: 'Activar' })).toHaveAttribute(
      'data-variant',
      'default',
    )
    await confirmIn(sp, 'Activar cliente', 'Activar')
    await expect(sp.getByTestId('tenant-status')).toHaveText('Activo')
    await expect(sp.getByTestId('status-notice')).toHaveText('Cliente activado; el sitio puede tardar hasta 60 s en reflejarlo.')
    await clearResolverCache(request)
    const res = await site.goto('/')
    expect(res?.status()).toBe(200)
    await expect(site).toHaveTitle(NAME)
    await expect(site.getByText('Sitio en mantenimiento')).toHaveCount(0)

    // Activo de nuevo: su admin sí escribe (la misma acción que antes se rechazó ahora marca el boleto pagado).
    await ap.reload()
    await ap.getByRole('checkbox', { name: 'Seleccionar 007' }).check()
    await ap.getByRole('toolbar', { name: 'Acciones con la selección' }).getByRole('button', { name: 'Marcar pagado' }).click()
    await ap.getByRole('dialog').getByRole('button', { name: 'Confirmar pago' }).click()
    await expect(ap.getByText('1 boleto marcado como pagado.')).toBeVisible(SLOW)
    await withSql(async (sql) => {
      const [k] = await sql`select status from tickets where tenant_id = ${tenantId} and number = ${NUMBER}`
      expect(k.status).toBe('paid')
    })
  } finally {
    if (proxyLocked) unlockResource(PROXY_CACHE_LOCK)
    await superCtx.close()
    await adminCtx.close()
    await deleteTestTenant(tenantId)
    for (const ip of ips) await clearIpLimits(ip)
  }
})
