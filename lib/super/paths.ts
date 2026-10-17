/** Rutas de la plataforma (dominio `PLATFORM_DOMAIN`). Puro: lo usan el proxy, el servidor y el cliente. */
import { safeNextWithin } from '@/lib/admin/paths'

export const SUPER_HOME = '/super'
export const SUPER_LOGIN = '/super/login'
export const SUPER_ACCEPT = '/super/aceptar'
export const SUPER_RECOVER = '/super/recuperar'
export const SUPER_CLIENTS = '/super/clientes'
export const SUPER_NEW_CLIENT = '/super/clientes/nuevo'

/**
 * Ruta interna de la landing de la plataforma. `app/(platform)/page.tsx` chocaría con la portada del
 * cliente (`app/(public)/page.tsx`, también `/`), así que la landing vive aquí y el proxy reescribe `/`
 * del dominio de plataforma a esta ruta. En dominios de cliente responde 404.
 */
export const PLATFORM_LANDING = '/plataforma'

/** Header de request (puesto por el proxy, nunca del navegador) con la ruta+query de `/super` solicitada. */
export const SUPER_PATH_HEADER = 'x-super-path'

/** `/super` o `/super/…` (no `/superman`). */
export function isSuperPath(pathname: string): boolean {
  return pathname === SUPER_HOME || pathname.startsWith(SUPER_HOME + '/')
}

/** Rutas de `/super` accesibles sin sesión: login, aceptar enlace y recuperar contraseña (con subrutas). */
export function isOpenSuperPath(pathname: string): boolean {
  return [SUPER_LOGIN, SUPER_ACCEPT, SUPER_RECOVER].some((p) => pathname === p || pathname.startsWith(p + '/'))
}

/** Rutas que solo existen en el dominio de plataforma (en un cliente → 404). */
export function isPlatformOnlyPath(pathname: string): boolean {
  return isSuperPath(pathname) || pathname === PLATFORM_LANDING || pathname.startsWith(PLATFORM_LANDING + '/')
}

/** Destino seguro tras iniciar sesión en la plataforma: solo `/super` o `/super/…` (nunca el login). */
export function safeSuperNext(next: string | null | undefined): string | null {
  return safeNextWithin(next, isSuperPath, isOpenSuperPath)
}

/** URL del login de la plataforma con `next` (solo si es seguro y distinto de la portada). */
export function superLoginUrl(next?: string | null): string {
  const safe = safeSuperNext(next)
  return safe && safe !== SUPER_HOME ? `${SUPER_LOGIN}?next=${encodeURIComponent(safe)}` : SUPER_LOGIN
}
