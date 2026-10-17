/*
 * Cabeceras de seguridad de todas las respuestas (`next.config.ts` → `headers()`). Puro: se evalúa al
 * compilar/arrancar con las variables de entorno de ese momento.
 *
 * CSP sin nonce: la app usa Cache Components y prerender parcial (`partialPrefetching`), incompatibles con
 * nonces por petición (docs de Next 16.4, "Content Security Policy"). Por eso `script-src` lleva
 * `'unsafe-inline'` (scripts en línea de Next con la carga RSC) y la protección viene de limitar orígenes:
 * scripts solo propios (+ Vercel Analytics y el worker de `browser-image-compression`), conexiones solo a la
 * app y a Supabase (https + wss de Realtime), sin iframes de terceros ni incrustar la app (`frame-ancestors`).
 */

/** Script exacto que el worker de `browser-image-compression` (comprobantes) importa desde jsDelivr. */
export const IMAGE_COMPRESSION_WORKER = 'https://cdn.jsdelivr.net/npm/browser-image-compression@2.0.2/dist/browser-image-compression.js'
/** Vercel Web Analytics / Speed Insights (en producción se sirven desde `/_vercel/…`, mismo origen). */
const VERCEL_SCRIPTS = 'https://va.vercel-scripts.com'

/** Orígenes https y wss del proyecto de Supabase; sin URL válida → cualquier `*.supabase.co`. */
export function supabaseOrigins(url: string | undefined): { https: string; wss: string } {
  try {
    if (url) {
      const u = new URL(url)
      if (u.protocol === 'https:' || u.protocol === 'http:') {
        return { https: u.origin, wss: `${u.protocol === 'https:' ? 'wss' : 'ws'}://${u.host}` }
      }
    }
  } catch {
    // URL inválida: comodín.
  }
  return { https: 'https://*.supabase.co', wss: 'wss://*.supabase.co' }
}

export function contentSecurityPolicy(opts: { supabaseUrl: string | undefined; dev: boolean }): string {
  const sb = supabaseOrigins(opts.supabaseUrl)
  const directives: [string, ...string[]][] = [
    ['default-src', "'self'"],
    // 'unsafe-eval' solo en desarrollo (React reconstruye pilas de error con eval).
    ['script-src', "'self'", "'unsafe-inline'", ...(opts.dev ? ["'unsafe-eval'"] : []), VERCEL_SCRIPTS, IMAGE_COMPRESSION_WORKER],
    ['style-src', "'self'", "'unsafe-inline'"],
    ['img-src', "'self'", 'data:', 'blob:', sb.https],
    ['font-src', "'self'", 'data:'],
    ['connect-src', "'self'", sb.https, sb.wss, VERCEL_SCRIPTS],
    ['worker-src', "'self'", 'blob:'],
    ['media-src', "'self'", 'blob:', sb.https],
    ['manifest-src', "'self'"],
    ['frame-src', "'none'"],
    ['object-src', "'none'"],
    ['base-uri', "'self'"],
    ['form-action', "'self'"],
    ['frame-ancestors', "'none'"],
  ]
  const csp = directives.map((d) => d.join(' ')).join('; ')
  // En desarrollo (http://*.localhost) no se fuerzan subrecursos a https.
  return opts.dev ? csp : `${csp}; upgrade-insecure-requests`
}

export const PERMISSIONS_POLICY =
  'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), hid=(), midi=(), browsing-topics=(), interest-cohort=()'

export function securityHeaders(opts: { supabaseUrl: string | undefined; dev: boolean }): { key: string; value: string }[] {
  return [
    { key: 'Content-Security-Policy', value: contentSecurityPolicy(opts) },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'Permissions-Policy', value: PERMISSIONS_POLICY },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
  ]
}
