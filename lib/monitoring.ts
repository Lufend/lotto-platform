/**
 * Monitoreo (Vercel Web Analytics + Speed Insights). Sin PII:
 * - El panel (`/admin/**`, p. ej. `/admin/participantes/<teléfono>`) y `/super/**` no se reportan.
 * - Del resto solo llega origen + ruta: se quitan la query (`next=`, tokens…) y el hash (tokens de Supabase),
 *   y cualquier serie de 7 o más dígitos en la ruta se reemplaza por `[n]` (un teléfono nunca sale).
 */
const PRIVATE_PREFIXES = ['/admin', '/super']
const LONG_DIGITS = /\d{7,}/g

function isPrivatePath(pathname: string): boolean {
  const p = pathname.toLowerCase()
  return PRIVATE_PREFIXES.some((prefix) => p === prefix || p.startsWith(prefix + '/'))
}

/** URL que se puede reportar, o `null` si el evento no debe enviarse. */
export function scrubUrl(url: string): string | null {
  let origin = ''
  let pathname: string
  try {
    const u = new URL(url)
    origin = u.origin
    pathname = u.pathname
  } catch {
    pathname = url.split(/[?#]/)[0]
  }
  if (isPrivatePath(pathname)) return null
  return origin + pathname.replace(LONG_DIGITS, '[n]')
}

/** `beforeSend` común de Analytics y Speed Insights: descarta o limpia la URL del evento. */
export function scrubEvent<E extends { url: string }>(event: E): E | null {
  const url = scrubUrl(event.url)
  return url === null ? null : { ...event, url }
}

/** Solo en el despliegue de producción de Vercel (no en Preview, dev, e2e ni `next start` local). */
export function monitoringEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.VERCEL_ENV === 'production'
}
