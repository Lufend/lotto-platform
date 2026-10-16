/**
 * Decisión de 404 del proxy para el sitio público de un cliente. Puro (sin red): lo usa `proxy.ts` con los
 * datos de `getTenantSite` (lib/tenant-resolver.ts).
 */
import { slugCandidates } from '@/lib/domain/slugs'

/** Lo que el proxy sabe del sitio público de un cliente (caché 60 s). */
export type TenantSite = {
  /** Códigos de las rifas publicadas (`public_raffles`), en minúsculas. */
  codes: ReadonlySet<string>
  roulettePublic: boolean
  sourceAliasesEnabled: boolean
}

/**
 * Archivos de `public/` (rutas exactas). Una prueba unitaria verifica que coincide con la carpeta: el
 * proxy no lee el disco (en Vercel corre aparte de los archivos estáticos).
 */
export const PUBLIC_FILES: ReadonlySet<string> = new Set(['/file.svg', '/globe.svg', '/next.svg', '/vercel.svg', '/window.svg'])

/**
 * Rutas públicas de un solo segmento con página propia (`app/(public)/<x>`, `app/not-configured`); las
 * demás de un segmento caen en `app/(public)/[slug]`. Una prueba unitaria verifica que coincide con `app/`.
 */
export const STATIC_PUBLIC_SEGMENTS: ReadonlySet<string> = new Set([
  'agotados',
  'aviso-privacidad',
  'cerrado',
  'not-configured',
  'pagos',
  'ruleta',
])

export const ROULETTE_PATH = '/ruleta'

/**
 * ¿La respuesta de esta ruta depende de las rifas o la configuración del cliente? Solo `/ruleta` y las rutas
 * de un segmento que atiende `[slug]` (fuera de esas, el proxy no consulta nada).
 */
export function needsSiteCheck(pathname: string): boolean {
  if (pathname === ROULETTE_PATH) return true
  const m = /^\/([^/]+)$/.exec(pathname)
  if (!m) return false
  return !STATIC_PUBLIC_SEGMENTS.has(m[1]) && !PUBLIC_FILES.has(pathname)
}

/**
 * ¿Existe la página pública? (solo para rutas con `needsSiteCheck`). `/ruleta` solo si es pública;
 * `/{CODE}-{lista|verificador|boleto}` solo si la rifa está publicada (alias de origen `/{X}{t|f|n|v|s}…-lista`
 * solo si el cliente los habilita), con las mismas reglas que `app/(public)/[slug]/page.tsx`.
 */
export function publicPathExists(pathname: string, site: TenantSite): boolean {
  if (pathname === ROULETTE_PATH) return site.roulettePublic
  let segment: string
  try {
    segment = decodeURIComponent(pathname.slice(1))
  } catch {
    return false
  }
  const candidates = slugCandidates(segment)
  return candidates.some((c, i) => (i === 0 || site.sourceAliasesEnabled) && site.codes.has(c.code.toLowerCase()))
}
