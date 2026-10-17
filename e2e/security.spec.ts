import { randomUUID } from 'node:crypto'
import { test, expect, type Page } from '@playwright/test'
import { continueLink, hydrated, PLATFORM_URL, submitLogin } from './admin-helpers'
import { demoTenantId, serviceClient, sql } from './db'
import { withTestIp } from './test-ip'

/*
 * Plan 5 · Task 6: cabeceras de seguridad y recuperación de contraseña. Nunca se envía correo real: los
 * enlaces se generan con `generateLink` (no envía nada) para usuarios nuevos `@example.test`, que se borran
 * al final (cascada: membresías). El formulario solo se prueba con un correo inexistente (respuesta neutra,
 * sin envío) y nunca con los usuarios E2E (el SMTP de Supabase tiene límite y podría escribir a buzones reales).
 */
const authAdmin = serviceClient().auth.admin
test.use(withTestIp('security'))

const RECOVERY_SENT =
  'Si el correo corresponde a una cuenta con acceso, te enviamos un enlace para definir una nueva contraseña. Revisa tu bandeja de entrada y la de spam.'

const created: string[] = []
test.afterAll(async () => {
  for (const id of created) await authAdmin.deleteUser(id)
})

/** Usuario confirmado con contraseña conocida (sin correo) y el token_hash de su enlace de recuperación. */
async function userWithRecoveryLink(prefix: string): Promise<{ id: string; email: string; tokenHash: string }> {
  const email = `${prefix}+${randomUUID()}@example.test`
  const { data: u, error } = await authAdmin.createUser({ email, password: `Vieja-${randomUUID()}`, email_confirm: true })
  if (error || !u.user) throw new Error(`createUser: ${error?.code}`)
  created.push(u.user.id)
  const { data: link, error: linkErr } = await authAdmin.generateLink({ type: 'recovery', email })
  if (linkErr || !link.properties) throw new Error(`generateLink: ${linkErr?.code}`)
  return { id: u.user.id, email, tokenHash: link.properties.hashed_token }
}

async function defineNewPassword(page: Page, email: string): Promise<string> {
  await expect(page.getByRole('heading', { name: 'Define tu contraseña' })).toBeVisible()
  await expect(page.getByText(email)).toBeVisible()
  const password = `Nueva-${randomUUID()}`
  await page.getByLabel('Nueva contraseña').fill(password)
  await page.getByLabel('Confirmar contraseña').fill(password)
  await page.getByRole('button', { name: 'Guardar y entrar' }).click()
  return password
}

test.describe('cabeceras', () => {
  for (const [name, url] of [
    ['sitio público', '/'],
    ['login del panel', '/admin/login'],
    ['plataforma', `${PLATFORM_URL}/super/login`],
  ] as const) {
    test(`${name}: CSP, X-Frame-Options, Referrer-Policy, Permissions-Policy`, async ({ request }) => {
      const res = await request.get(url)
      expect(res.status()).toBe(200)
      const h = res.headers()
      expect(h['x-frame-options']).toBe('DENY')
      expect(h['referrer-policy']).toBe('strict-origin-when-cross-origin')
      expect(h['permissions-policy']).toContain('camera=()')
      expect(h['x-content-type-options']).toBe('nosniff')
      const csp = h['content-security-policy']
      expect(csp).toContain("default-src 'self'")
      expect(csp).toContain("frame-ancestors 'none'")
      expect(csp).toContain("object-src 'none'")
      expect(csp).toMatch(/connect-src 'self' https:\/\/[^ ]+ wss:\/\/[^ ;]+/)
    })
  }
})

test.describe('recuperación (panel)', () => {
  test('formulario: correo inexistente → mismo aviso neutro; formato inválido → error', async ({ page }) => {
    await page.goto('/admin/login')
    await hydrated(page.getByRole('link', { name: '¿Olvidaste tu contraseña?' }))
    await page.getByRole('link', { name: '¿Olvidaste tu contraseña?' }).click()
    await expect(page).toHaveURL(/\/admin\/recuperar$/)
    await expect(page.getByRole('heading', { name: 'Recuperar contraseña' })).toBeVisible()
    await hydrated(page.getByRole('button', { name: 'Enviar enlace' }))
    await page.getByLabel('Correo').fill('no-es-correo')
    await page.getByRole('button', { name: 'Enviar enlace' }).click()
    await expect(page.getByRole('main').getByRole('alert')).toHaveText('Escribe un correo válido.')
    await page.getByLabel('Correo').fill(`nadie+${randomUUID()}@example.test`)
    await page.getByRole('button', { name: 'Enviar enlace' }).click()
    await expect(page.getByRole('main').getByRole('status')).toHaveText(RECOVERY_SENT)
  })

  test('enlace token_hash de recuperación → nueva contraseña → entra; luego inicia sesión con ella', async ({ page }) => {
    const { id, email, tokenHash } = await userWithRecoveryLink('recupera')
    const [seller] = await sql`select id from sellers where tenant_id = ${await demoTenantId()} order by sort_order, id limit 1`
    await sql`insert into members (user_id, tenant_id, role, seller_id) values (${id}, ${await demoTenantId()}, 'seller', ${seller.id})`

    await page.goto(`/admin/aceptar?token_hash=${encodeURIComponent(tokenHash)}&type=recovery`)
    await continueLink(page)
    await expect(page).toHaveURL(/\/admin\/aceptar$/)
    const password = await defineNewPassword(page, email)
    await expect(page).toHaveURL(/\/admin$/)
    await hydrated(page.getByRole('button', { name: 'Cerrar sesión' }))
    await page.getByRole('button', { name: 'Cerrar sesión' }).click()
    await expect(page).toHaveURL(/\/admin\/login$/)
    await submitLogin(page, email, password)
    await expect(page).toHaveURL(/\/admin$/)

    // El enlace ya se usó: abrirlo otra vez no da formulario.
    await page.context().clearCookies()
    await page.goto(`/admin/aceptar?token_hash=${encodeURIComponent(tokenHash)}&type=recovery`)
    await continueLink(page)
    await expect(page).toHaveURL(/\/admin\/aceptar\?e=enlace$/)
    await expect(page.getByLabel('Nueva contraseña')).toHaveCount(0)
  })
})

test.describe('recuperación (plataforma)', () => {
  test.use({ baseURL: PLATFORM_URL })

  test('formulario neutro y enlace de recuperación del superadmin → /super', async ({ page }) => {
    await page.goto('/super/recuperar')
    await hydrated(page.getByRole('button', { name: 'Enviar enlace' }))
    await page.getByLabel('Correo').fill(`nadie+${randomUUID()}@example.test`)
    await page.getByRole('button', { name: 'Enviar enlace' }).click()
    await expect(page.getByRole('main').getByRole('status')).toHaveText(RECOVERY_SENT)

    const { id, email, tokenHash } = await userWithRecoveryLink('super-recupera')
    await sql`insert into members (user_id, tenant_id, role) values (${id}, null, 'superadmin')`
    await page.goto(`/super/aceptar?token_hash=${encodeURIComponent(tokenHash)}&type=recovery`)
    await expect(page.getByLabel('Nueva contraseña')).toHaveCount(0)
    await continueLink(page)
    await expect(page).toHaveURL(/\/super\/aceptar$/)
    await defineNewPassword(page, email)
    await expect(page).toHaveURL(/\/super$/)
  })

  test('aceptar sin enlace → mensaje', async ({ page }) => {
    await page.goto('/super/aceptar')
    await expect(page.getByRole('main').getByRole('alert')).toContainText('El enlace no es válido o ya caducó')
  })
})
