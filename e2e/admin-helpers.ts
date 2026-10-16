import path from 'node:path'
import { expect, type Page } from '@playwright/test'
import { config } from 'dotenv'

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
