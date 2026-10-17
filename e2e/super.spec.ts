import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { test, expect, type Page } from '@playwright/test'
import { credentials, hasCredentials, PLATFORM_URL, submitLogin } from './admin-helpers'
import { withSql } from './db'
import { clearIpLimits, testIp, withTestIp } from './test-ip'

// Plataforma (PLATFORM_DOMAIN = panel.localhost): landing, acceso de superadmin y alta de un cliente
// `e2e-<rand>` con dominio `e2e-<rand>.localhost`. Vercel queda `skipped` (sin VERCEL_API_TOKEN en dev).
// El primer administrador es el usuario E2E "outsider" (cuenta activa → solo membresía, sin correo).
// Limpieza: solo el cliente creado aquí, por id (cascada: dominio, membresía, auditoría), en el
// `finally` de la prueba.
const SHOTS = process.env.SHOTS === '1'
const SHOTS_DIR = path.join(__dirname, '..', '.superpowers', 'sdd', '2026-10-16-plan-4-ruleta-ganadores-superadmin')

const RAND = randomBytes(3).toString('hex')
const SLUG = `e2e-${RAND}`
const DOMAIN = `${SLUG}.localhost`
const NAME = `Rifas E2E ${RAND}`

test.use({ baseURL: PLATFORM_URL, ...withTestIp('super') })

/** Borra solo el cliente de esta corrida (slug aleatorio `e2e-<rand>`), por id. */
async function deleteCreatedTenant() {
  await withSql(async (sql) => {
    const rows = await sql<{ id: string }[]>`select id from tenants where slug = ${SLUG}`
    for (const { id } of rows) await sql`delete from tenants where id = ${id}`
  })
}

async function superLogin(page: Page, role: 'super' | 'admin', next?: string) {
  const { email, password } = credentials(role)
  await page.goto(next ? `/super/login?next=${encodeURIComponent(next)}` : '/super/login')
  await submitLogin(page, email, password)
}

test('landing de la plataforma: nombre, oferta y contacto; sin datos de clientes', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Qué ofrecemos' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Contacto' })).toBeVisible()
  await expect(page.getByText('demo', { exact: false })).toHaveCount(0)
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS_DIR, 'task-5-landing-1280.png'), fullPage: true })
})

test('rutas de cliente en la plataforma → 404; /super en un cliente → 404', async ({ page, request }) => {
  // Rutas con punto que no son archivos de public/ también (antes caían en [slug] con 200).
  for (const p of ['/admin', '/admin/login', '/D001', '/D001-lista', '/api/tickets', '/x.png', '/apple-touch-icon.png']) {
    const res = await request.get(p, { maxRedirects: 0 })
    expect(res.status(), p).toBe(404)
  }
  const file = await request.get('/file.svg')
  expect(file.status()).toBe(200)
  expect(file.headers()['content-type']).toContain('image/svg+xml')
  const res = await request.get('http://demo.localhost:3000/super/login', { maxRedirects: 0 })
  expect(res.status()).toBe(404)
  await page.goto('/admin')
  await expect(page.getByRole('heading', { name: 'Página no encontrada' })).toBeVisible()
})

test('sin sesión: /super/clientes → login con next', async ({ page }) => {
  await page.goto('/super/clientes')
  await expect(page).toHaveURL(/\/super\/login\?next=%2Fsuper%2Fclientes$/)
  await expect(page.getByRole('heading', { name: 'Iniciar sesión' })).toBeVisible()
})

test('admin de un cliente en /super → acceso denegado', async ({ page }) => {
  test.skip(!hasCredentials('admin'), 'Sin usuarios E2E: ejecuta npm run e2e:users')
  await superLogin(page, 'admin')
  await expect(page).toHaveURL(/\/super\/login\?e=sin-acceso$/)
  await expect(page.getByRole('alert').filter({ hasText: 'Tu cuenta no tiene acceso a la plataforma.' })).toBeVisible()
  // La sesión se cerró: /super vuelve a pedir login.
  await page.goto('/super')
  await expect(page).toHaveURL(/\/super\/login$/)
})

test('superadmin: métricas → nuevo cliente → resultado con pasos → lista → su sitio', async ({ page, browser }, info) => {
  test.skip(!hasCredentials('super') || !hasCredentials('outsider'), 'Sin usuarios E2E: ejecuta npm run e2e:users')
  test.setTimeout(90_000)
  try {
    await superLogin(page, 'super', '/super')
    await expect(page).toHaveURL(`${PLATFORM_URL}/super`)
    const metrics = page.getByRole('region', { name: 'Métricas' })
    for (const label of ['Clientes activos', 'Rifas activas', 'Boletos vendidos', '$ Confirmado']) {
      await expect(metrics.getByText(label)).toBeVisible()
    }
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS_DIR, 'task-5-metricas-1280.png'), fullPage: true })

    await page.getByRole('link', { name: 'Nuevo cliente' }).click()
    await expect(page.getByRole('heading', { name: 'Nuevo cliente' })).toBeVisible()

    // Slug existente → error del campo (super_create_tenant: invalid_input 'slug'); nada se crea.
    await page.getByLabel('Nombre').fill(NAME)
    await page.getByLabel('Identificador').fill('demo')
    await page.getByLabel('Dominio').fill(`https://${DOMAIN}/`)
    await page.getByLabel('Color de marca (opcional)').fill('#1d4ed8')
    await page.getByLabel('Correo del administrador').fill(credentials('outsider').email)
    await page.getByRole('button', { name: 'Crear cliente' }).click()
    await expect(page.getByText('Ese identificador ya existe o no es válido.')).toBeVisible()

    await page.getByLabel('Identificador').fill(SLUG)
    await page.getByRole('button', { name: 'Crear cliente' }).click()
    await expect(page.getByRole('status')).toContainText(`Cliente creado: ${NAME}`)
    await expect(page.getByRole('status')).toContainText(DOMAIN)
    await expect(page.getByText(/Vercel no está configurado en este entorno/)).toBeVisible()
    await expect(page.getByTestId('accept-url')).toHaveText(`http://${DOMAIN}:3000/admin/aceptar`)
    // Mensaje neutro: igual que para un correo nuevo.
    await expect(page.getByTestId('invite-result')).toHaveText(
      `Listo: ${credentials('outsider').email} tiene acceso. Si aún no tiene contraseña, recibirá un correo para definirla.`,
    )
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS_DIR, 'task-5-resultado-1280.png'), fullPage: true })

    // Guardado: dominio normalizado y primario, color, membresía admin del outsider.
    await withSql(async (sql) => {
      const [t] = await sql<{ id: string; brand_color: string | null; status: string }[]>`
        select id, brand_color, status from tenants where slug = ${SLUG}`
      expect(t.status).toBe('active')
      expect(t.brand_color).toBe('#1D4ED8')
      const doms = await sql`select domain, is_primary from tenant_domains where tenant_id = ${t.id}`
      expect(doms.map((d) => [d.domain, d.is_primary])).toEqual([[DOMAIN, true]])
      const mem = await sql`
        select m.role from members m join auth.users u on u.id = m.user_id
        where m.tenant_id = ${t.id} and lower(u.email) = lower(${credentials('outsider').email})`
      expect(mem.map((m) => m.role)).toEqual(['admin'])
    })

    // Lista: búsqueda por slug.
    await page.getByRole('link', { name: 'Ver clientes' }).click()
    await page.getByRole('searchbox', { name: 'Buscar cliente' }).fill(SLUG)
    await page.getByRole('button', { name: 'Buscar' }).click()
    await expect(page).toHaveURL(new RegExp(`/super/clientes\\?q=${SLUG}`))
    const row = page.locator(`tr[data-slug="${SLUG}"]`)
    await expect(row).toContainText(NAME)
    await expect(row).toContainText(DOMAIN)
    await expect(row).toContainText('Activo')
    await expect(row).toContainText('sin verificar')
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS_DIR, 'task-5-clientes-1280.png'), fullPage: true })

    // El sitio del cliente nuevo responde en su host (regla de desarrollo <slug>.localhost).
    const siteIp = testIp('super-sitio', info)
    const ctx = await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': siteIp } })
    try {
      const site = await ctx.newPage()
      const res = await site.goto(`http://${DOMAIN}:3000/`)
      expect(res?.status()).toBe(200)
      await expect(site).toHaveTitle(NAME)
      await expect(site.getByText('Sitio no configurado')).toHaveCount(0)
    } finally {
      await ctx.close()
      await clearIpLimits(siteIp)
    }

    // Cerrar sesión.
    await page.getByRole('button', { name: 'Cerrar sesión' }).click()
    await expect(page).toHaveURL(/\/super\/login$/)
  } finally {
    await deleteCreatedTenant()
  }
})
