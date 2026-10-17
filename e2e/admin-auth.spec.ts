import { randomUUID } from 'node:crypto'
import { test, expect, type Page } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import { continueLink, credentials, hydrated, loginAs, storageStatePath, submitLogin } from './admin-helpers'
import { serviceClient, sql } from './db'
import { withTestIp } from './test-ip'

const authAdmin = serviceClient().auth.admin
test.use(withTestIp('admin-auth'))

const nav = (page: Page) => page.getByRole('navigation', { name: 'Panel' })

test.describe('sin sesión', () => {
  test('/admin → login; /admin/rifas → login con next', async ({ page }) => {
    await page.goto('/admin')
    await expect(page).toHaveURL(/\/admin\/login$/)
    await expect(page.getByRole('heading', { name: 'Iniciar sesión' })).toBeVisible()
    await expect(page.getByText('Panel', { exact: true })).toBeVisible()

    await page.goto('/admin/rifas')
    const url = new URL(page.url())
    expect(url.pathname).toBe('/admin/login')
    expect(url.searchParams.get('next')).toBe('/admin/rifas')
  })

  test('contraseña incorrecta → mensaje', async ({ page }) => {
    await page.goto('/admin/login')
    await submitLogin(page, credentials('admin').email, 'no-es-la-contraseña-123')
    await expect(page.getByRole('main').getByRole('alert')).toHaveText('Correo o contraseña incorrectos')
    await expect(page).toHaveURL(/\/admin\/login$/)
    // El correo se conserva para reintentar.
    await expect(page.getByLabel('Correo')).toHaveValue(credentials('admin').email)
  })

  test('usuario sin membresía en demo → login?e=sin-acceso y sin sesión', async ({ page }) => {
    await loginAs(page, 'outsider')
    await expect(page).toHaveURL(/\/admin\/login\?e=sin-acceso$/)
    await expect(page.getByRole('main').getByRole('alert')).toHaveText('Tu cuenta no tiene acceso a este panel.')
    await page.goto('/admin')
    await expect(page).toHaveURL(/\/admin\/login$/)
  })

  test('aceptar sin enlace válido → mensaje', async ({ page }) => {
    await page.goto('/admin/aceptar')
    await expect(page.getByRole('main').getByRole('alert')).toContainText('El enlace no es válido o ya caducó')
    await page.goto('/admin/aceptar?token_hash=invalido&type=invite')
    await continueLink(page)
    await expect(page).toHaveURL(/\/admin\/aceptar\?e=enlace$/)
    await expect(page.getByRole('main').getByRole('alert')).toContainText('El enlace no es válido o ya caducó')
  })
})

test.describe('aceptar con sesión ya iniciada', () => {
  test.use({ storageState: storageStatePath('admin') })

  test('sin enlace recién verificado no hay formulario de contraseña', async ({ page }) => {
    await page.goto('/admin/aceptar')
    await expect(page.getByRole('heading', { name: 'Define tu contraseña' })).toBeVisible()
    await expect(page.getByRole('main').getByRole('alert')).toContainText('El enlace no es válido o ya caducó')
    await expect(page.getByLabel('Nueva contraseña')).toHaveCount(0)
  })
})

test.describe('login', () => {
  test('admin ve Inicio y Configuración; next interno se respeta', async ({ page }) => {
    await loginAs(page, 'admin', '/admin/boletos')
    await expect(page).toHaveURL(/\/admin\/boletos$/)
    await nav(page).getByRole('link', { name: 'Inicio' }).click()
    await expect(page).toHaveURL(/\/admin$/)
    await expect(page.getByRole('heading', { name: /^(Inicio|Tus números)$/ })).toBeVisible()
    await expect(nav(page).getByRole('link', { name: 'Configuración' })).toBeVisible()
    await expect(nav(page).getByRole('link', { name: 'Rifas' })).toBeVisible()
    await expect(nav(page).getByRole('link', { name: 'Inicio' })).toHaveAttribute('aria-current', 'page')
    await page.goto('/admin/configuracion')
    await expect(page.getByRole('heading', { name: 'Configuración' })).toBeVisible()
  })

  test('next externo se ignora', async ({ page }) => {
    await loginAs(page, 'admin', '//evil.example/admin')
    await expect(page).toHaveURL(/demo\.localhost:3000\/admin$/)
  })

  test('cerrar sesión → vuelve al login y /admin pide sesión', async ({ page }) => {
    await loginAs(page, 'admin')
    await expect(page.getByRole('heading', { name: /^(Inicio|Tus números)$/ })).toBeVisible()
    await hydrated(page.getByRole('button', { name: 'Cerrar sesión' }))
    await page.getByRole('button', { name: 'Cerrar sesión' }).click()
    await expect(page).toHaveURL(/\/admin\/login$/)
    await page.goto('/admin')
    await expect(page).toHaveURL(/\/admin\/login$/)
  })
})

test.describe('vendedor', () => {
  test.use({ storageState: storageStatePath('seller') })

  test('no ve Configuración ni Rifas; /admin/configuracion → acceso denegado', async ({ page }) => {
    await page.goto('/admin')
    await expect(page.getByRole('heading', { name: /^(Inicio|Tus números)$/ })).toBeVisible()
    await expect(nav(page).getByRole('link', { name: 'Boletos' })).toBeVisible()
    await expect(nav(page).getByRole('link', { name: 'Configuración' })).toHaveCount(0)
    await expect(nav(page).getByRole('link', { name: 'Rifas' })).toHaveCount(0)
    for (const path of ['/admin/configuracion', '/admin/rifas']) {
      await page.goto(path)
      await expect(page.getByRole('heading', { name: 'Acceso denegado' })).toBeVisible()
    }
  })
})

test.describe('móvil', () => {
  test.use({ storageState: storageStatePath('admin'), viewport: { width: 390, height: 844 } })

  test('menú desplegable con las secciones', async ({ page }) => {
    await page.goto('/admin')
    await expect(nav(page)).toBeHidden()
    await hydrated(page.getByRole('button', { name: 'Menú' }))
    await page.getByRole('button', { name: 'Menú' }).click()
    await page.getByRole('menuitem', { name: 'Configuración' }).click()
    await expect(page).toHaveURL(/\/admin\/configuracion$/)
    await expect(page.getByRole('heading', { name: 'Configuración' })).toBeVisible()
  })
})

test.describe('invitación', () => {
  const created: string[] = []
  test.afterAll(async () => {
    for (const id of created) await authAdmin.deleteUser(id)
  })

  /** Invita (sin enviar correo) a un vendedor de demo; devuelve el token_hash del enlace. */
  async function invite(): Promise<{ email: string; tokenHash: string }> {
    const email = `invitado+${randomUUID()}@demo.test`
    const { data, error } = await authAdmin.generateLink({ type: 'invite', email })
    if (error || !data.user) throw new Error(`generateLink: ${error?.code}`)
    created.push(data.user.id)
    const [row] = await sql`
      select s.tenant_id, s.id from sellers s join tenants t on t.id = s.tenant_id
      where t.slug = 'demo' and s.name = 'Vendedor 1' limit 1`
    await sql`insert into members (user_id, tenant_id, role, seller_id) values (${data.user.id}, ${row.tenant_id}, 'seller', ${row.id})`
    return { email, tokenHash: data.properties.hashed_token }
  }

  async function definePassword(page: Page, email: string) {
    await expect(page.getByRole('heading', { name: 'Define tu contraseña' })).toBeVisible()
    await expect(page.getByText(email)).toBeVisible()
    await page.getByLabel('Nueva contraseña').fill('corta')
    await page.getByLabel('Confirmar contraseña').fill('corta')
    await page.getByRole('button', { name: 'Guardar y entrar' }).click()
    await expect(page.getByRole('main').getByRole('alert')).toHaveText('La contraseña debe tener al menos 10 caracteres')
    const password = `Prueba-${randomUUID()}`
    await page.getByLabel('Nueva contraseña').fill(password)
    await page.getByLabel('Confirmar contraseña').fill(password + 'x')
    await page.getByRole('button', { name: 'Guardar y entrar' }).click()
    await expect(page.getByRole('main').getByRole('alert')).toHaveText('Las contraseñas no coinciden')
    await page.getByLabel('Nueva contraseña').fill(password)
    await page.getByLabel('Confirmar contraseña').fill(password)
    await page.getByRole('button', { name: 'Guardar y entrar' }).click()
    await expect(page).toHaveURL(/\/admin$/)
    await expect(page.getByRole('heading', { name: /^(Inicio|Tus números)$/ })).toBeVisible()
    return password
  }

  test('enlace con token_hash → Continuar → define contraseña → entra; luego inicia sesión con ella', async ({ page, request }) => {
    const { email, tokenHash } = await invite()
    const link = `/admin/aceptar?token_hash=${encodeURIComponent(tokenHash)}&type=invite`
    // Un escáner de correo abre el enlace (GET) antes que la persona: no lo consume.
    const scan = await request.get(link)
    expect(scan.status()).toBe(200)
    expect(scan.headers()['set-cookie'] ?? '').not.toContain('invite_verified')
    await page.goto(link)
    await expect(page.getByRole('button', { name: 'Continuar' })).toBeVisible()
    await expect(page.getByLabel('Nueva contraseña')).toHaveCount(0)
    await continueLink(page)
    await expect(page).toHaveURL(/\/admin\/aceptar$/)
    const password = await definePassword(page, email)
    // La cookie del enlace se consumió: con la sesión abierta ya no se ofrece cambiar la contraseña.
    await page.goto('/admin/aceptar')
    await expect(page.getByLabel('Nueva contraseña')).toHaveCount(0)
    await expect(page.getByRole('main').getByRole('alert')).toContainText('El enlace no es válido o ya caducó')
    await page.goto('/admin')

    await hydrated(page.getByRole('button', { name: 'Cerrar sesión' }))

    await page.getByRole('button', { name: 'Cerrar sesión' }).click()
    await expect(page).toHaveURL(/\/admin\/login$/)
    await submitLogin(page, email, password)
    await expect(page).toHaveURL(/\/admin$/)
  })

  test('enlace válido de un usuario sin membresía en este cliente → sin formulario', async ({ page }) => {
    const email = `ajeno+${randomUUID()}@demo.test`
    const { data, error } = await authAdmin.generateLink({ type: 'invite', email })
    if (error || !data.user) throw new Error(`generateLink: ${error?.code}`)
    created.push(data.user.id)
    await page.goto(`/admin/aceptar?token_hash=${encodeURIComponent(data.properties.hashed_token)}&type=invite`)
    await continueLink(page)
    await expect(page).toHaveURL(/\/admin\/aceptar$/)
    await expect(page.getByRole('main').getByRole('alert')).toHaveText('Tu cuenta no tiene acceso a este panel.')
    await expect(page.getByLabel('Nueva contraseña')).toHaveCount(0)
  })

  test('flujo implícito (#access_token) eliminado: el fragmento se ignora y no hay formulario', async ({ page }) => {
    const { tokenHash } = await invite()
    // Sesión válida en el fragmento (canjeada fuera del navegador): ya no se acepta.
    const anon = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const { data, error } = await anon.auth.verifyOtp({ type: 'invite', token_hash: tokenHash })
    if (error || !data.session) throw new Error(`verifyOtp: ${error?.code}`)
    const { access_token, refresh_token } = data.session
    await page.goto(`/admin/aceptar#access_token=${access_token}&refresh_token=${refresh_token}&type=invite`)
    await expect(page.getByRole('main').getByRole('alert')).toContainText('El enlace no es válido o ya caducó')
    await expect(page.getByLabel('Nueva contraseña')).toHaveCount(0)
  })
})
