/** Rutas del panel (puro: lo usan el proxy, el servidor y el cliente). */

export const ADMIN_HOME = '/admin'
export const ADMIN_LOGIN = '/admin/login'
export const ADMIN_ACCEPT = '/admin/aceptar'
export const ADMIN_RECOVER = '/admin/recuperar'
export const ADMIN_DENIED = '/admin/denegado'

/** Header de request (puesto por el proxy, nunca del navegador) con la ruta+query del panel solicitada. */
export const ADMIN_PATH_HEADER = 'x-admin-path'

/** `/admin` o `/admin/…` (no `/administrador`). */
export function isAdminPath(pathname: string): boolean {
  return pathname === ADMIN_HOME || pathname.startsWith(ADMIN_HOME + '/')
}

/** Rutas del panel accesibles sin sesión: login, aceptar enlace y recuperar contraseña (con sus subrutas). */
export function isOpenAdminPath(pathname: string): boolean {
  return [ADMIN_LOGIN, ADMIN_ACCEPT, ADMIN_RECOVER].some((p) => pathname === p || pathname.startsWith(p + '/'))
}

/**
 * Destino seguro tras iniciar sesión: solo rutas internas del panel (`/admin` o `/admin/…`, `/admin?…`).
 * Rechaza `//`, esquemas, barras invertidas, caracteres de control y la página de login misma.
 * Devuelve null si no es aceptable.
 */
export function safeNext(next: string | null | undefined): string | null {
  return safeNextWithin(next, isAdminPath, isOpenAdminPath)
}

/**
 * `safeNext` genérico: `next` debe ser una ruta relativa al origen dentro del área (`isArea`) y no una
 * de sus rutas abiertas (`isOpen`: login, aceptar…). Lo usan el panel y la plataforma (`/super`).
 */
export function safeNextWithin(
  next: string | null | undefined,
  isArea: (pathname: string) => boolean,
  isOpen: (pathname: string) => boolean,
): string | null {
  if (typeof next !== 'string' || next.length === 0 || next.length > 2048) return null
  if (/[\\\u0000-\u001f\u007f]/.test(next)) return null
  if (next.startsWith('//')) return null
  const pathname = next.split(/[?#]/, 1)[0]
  if (!isArea(pathname)) return null
  if (pathname.includes('//') || pathname.split('/').some((s) => s === '..' || s === '.')) return null
  if (isOpen(pathname)) return null
  // Debe resolverse a la misma ruta relativa al origen (sin cambio de host).
  try {
    const u = new URL(next, 'http://x.invalid')
    if (u.host !== 'x.invalid' || u.pathname !== pathname) return null
  } catch {
    return null
  }
  return next
}

/** URL del login con `next` (solo si es un destino seguro distinto de la portada del panel). */
export function loginUrl(next?: string | null): string {
  const safe = safeNext(next)
  return safe && safe !== ADMIN_HOME ? `${ADMIN_LOGIN}?next=${encodeURIComponent(safe)}` : ADMIN_LOGIN
}
