import path from 'node:path'
import { expect, type Locator, type Page } from '@playwright/test'
import { config } from 'dotenv'
import { lockResource, unlockResource } from './phone-lock'

config({ path: '.env.test', quiet: true })

/** Usuarios creados por `npm run e2e:users` (credenciales en .env.test; nunca se imprimen). */
export type E2ERole = 'admin' | 'seller' | 'outsider' | 'super'

export function credentials(role: E2ERole): { email: string; password: string } {
  const key = role.toUpperCase()
  const email = process.env[`E2E_${key}_EMAIL`]
  const password = process.env[`E2E_${key}_PASSWORD`]
  if (!email || !password) throw new Error(`Faltan E2E_${key}_EMAIL/PASSWORD: ejecuta npm run e2e:users`)
  return { email, password }
}

export function hasCredentials(role: E2ERole): boolean {
  const key = role.toUpperCase()
  return !!process.env[`E2E_${key}_EMAIL`] && !!process.env[`E2E_${key}_PASSWORD`]
}

/**
 * Sesiones guardadas por `admin.setup.ts` (proyecto `setup`) para que las specs del panel no
 * repitan el login: `test.use({ storageState: storageStatePath('admin') })`.
 * No usar en pruebas que cierran sesión: revocaría la sesión compartida.
 */
export function storageStatePath(role: Exclude<E2ERole, 'outsider' | 'super'>): string {
  return path.join(__dirname, '.auth', `${role}.json`)
}

/** Dominio de plataforma en desarrollo (`PLATFORM_DOMAIN=panel.localhost`): landing y `/super`. */
export const PLATFORM_URL = 'http://panel.localhost:3000'

/** Llena y envía el formulario de login (no espera el destino). */
export async function submitLogin(page: Page, email: string, password: string) {
  await expect(page.getByRole('heading', { name: 'Iniciar sesión' })).toBeVisible()
  await page.getByLabel('Correo', { exact: true }).fill(email)
  await page.getByLabel('Contraseña', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Entrar' }).click()
}

/** Inicia sesión con un rol desde `/admin/login` (opcional `next`) y espera salir del login. */
export async function loginAs(page: Page, role: E2ERole, next?: string) {
  const { email, password } = credentials(role)
  await page.goto(next ? `/admin/login?next=${encodeURIComponent(next)}` : '/admin/login')
  await submitLogin(page, email, password)
  if (role !== 'outsider') await expect(page).not.toHaveURL(/\/admin\/login/)
}

/** Candado de la caché del proxy: super-tenant.spec lo toma mientras depende de una entrada en caché. */
export const PROXY_CACHE_LOCK = 'proxy-cache'

/**
 * Vacía las cachés del proxy (cliente por host; rifas publicadas y opciones del sitio por cliente, 60 s) con
 * la ruta solo de desarrollo `POST /__dev/tenant-cache`. Úsala tras publicar una rifa o cambiar
 * `roulette_public` por SQL o el panel: el proxy refresca antes de responder 404, pero a lo más una vez cada 5 s
 * por cliente, y otra spec en paralelo pudo gastar ese refresco. Vaciar es global: espera el candado
 * `proxy-cache` (super-tenant.spec prueba la ventana en que el proxy aún tiene en caché un cliente "activo").
 * Con `next start` (E2E_PROD) no hay ruta: no hace nada.
 */
export async function clearProxyCache(): Promise<void> {
  await lockResource(PROXY_CACHE_LOCK)
  try {
    const res = await fetch('http://localhost:3000/__dev/tenant-cache', { method: 'POST' })
    if (res.status !== 204 && !process.env.E2E_PROD) throw new Error(`No se pudo vaciar la caché del proxy (${res.status})`)
  } finally {
    unlockResource(PROXY_CACHE_LOCK)
  }
}

/**
 * Espera a que React haya hidratado `locator` (el nodo ya tiene su fiber). Antes de eso, escribir en un campo
 * controlado o hacer clic puede perderse: la hidratación restablece el valor y el clic cae en el HTML sin
 * manejadores. Con el servidor de dev cargado la hidratación puede tardar varios segundos tras `goto`.
 */
export async function hydrated(locator: Locator): Promise<void> {
  await expect
    .poll(() => locator.evaluate((el) => Object.keys(el).some((k) => k.startsWith('__reactFiber$'))), {
      message: 'el elemento está hidratado',
    })
    .toBe(true)
}

/**
 * Enlace de invitación o recuperación: el GET solo muestra "Continuar" (no consume el token: los escáneres de
 * correo lo abren antes que la persona); el clic (POST) lo canjea con `verifyOtp`.
 */
export async function continueLink(page: Page): Promise<void> {
  const button = page.getByRole('button', { name: 'Continuar' })
  await hydrated(button)
  await button.click()
}
