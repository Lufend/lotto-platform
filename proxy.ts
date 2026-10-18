import { NextResponse, type NextRequest } from 'next/server'
import { DEV_RESOLVER_CACHE_PATH, devResolverCacheClearAllowed, hostToLookup, requestHost, TENANT_HEADER } from '@/lib/tenant'
import { clearTenantResolverCache, getTenantSite, resolveTenant, SITE_REFRESH_MIN_MS } from '@/lib/tenant-resolver'
import { needsSiteCheck, PUBLIC_FILES, publicPathExists } from '@/lib/public-routes'
import { refreshSession } from '@/lib/supabase/proxy'
import { HEALTH_PATH } from '@/lib/api/health-path'
import { ADMIN_PATH_HEADER, isAdminPath, isOpenAdminPath, loginUrl } from '@/lib/admin/paths'
import {
  isOpenSuperPath,
  isPlatformOnlyPath,
  isSuperPath,
  PLATFORM_LANDING,
  SUPER_PATH_HEADER,
  superLoginUrl,
} from '@/lib/super/paths'

/**
 * Destino de rewrite para responder 404 con la página `not-found` de la app: no coincide con ninguna
 * ruta (dos segmentos: no la captura `app/(public)/[slug]`), así que Next responde con status 404 real
 * (un `notFound()` dentro de una página ya en streaming respondería 200). `app/not-found.tsx` muestra el
 * tema del cliente cuando el rewrite lleva `x-tenant-id`.
 */
const NOT_FOUND_REWRITE = '/no-encontrado/404'

/**
 * Resolución del cliente por dominio (spec §2.1). Next 16: `proxy.ts` (antes `middleware.ts`).
 * - Inyecta `x-tenant-id` en la request (lo lee `getTenant()`).
 * - Host desconocido → rewrite a `/not-configured`; cliente suspendido → `/not-configured?m=suspended`
 *   ("Sitio en mantenimiento"). La resolución se cachea 60 s en el proceso del proxy (`resolveTenant`).
 * - `/api/health` pasa directo en cualquier host (sin cliente ni `x-tenant-id`).
 * - Solo en desarrollo: `POST /__dev/tenant-cache` desde un host local vacía esa caché (E2E).
 * - Panel (`/admin/**`): refresca la sesión de Supabase (cookies) y, sin sesión, manda las
 *   navegaciones GET al login con `next`. La autorización real (membresía y rol) es `requireMember()`.
 * - Dominio de plataforma (`PLATFORM_DOMAIN`): ver `platformProxy`. En dominios de cliente, las rutas
 *   de la plataforma (`/super/**`, la landing interna) responden 404.
 * - Sitio público: 404 real a `/{CODE}-{página}` sin rifa publicada o con página desconocida y a `/ruleta`
 *   si no es pública (`publicRouteMissing`).
 */
export async function proxy(request: NextRequest) {
  const host = requestHost(request.headers.get('host') ?? request.nextUrl.host, request.headers.get('x-forwarded-host'))
  if (request.nextUrl.pathname === DEV_RESOLVER_CACHE_PATH && devResolverCacheClearAllowed(request.method, host)) {
    clearTenantResolverCache()
    return new NextResponse(null, { status: 204 })
  }
  // Chequeo de salud: en cualquier host y sin resolver cliente (ni 404 de plataforma ni `/not-configured`).
  if (request.nextUrl.pathname === HEALTH_PATH) return NextResponse.next({ request: { headers: forwardHeaders(request) } })
  const lookup = hostToLookup(host, request.nextUrl.searchParams, process.env.PLATFORM_DOMAIN ?? '')

  if (lookup.kind === 'platform') return platformProxy(request)

  const tenant = await resolveTenant(lookup)
  if (!tenant || tenant.status === 'suspended') {
    const url = request.nextUrl.clone()
    url.pathname = '/not-configured'
    url.search = tenant ? '?m=suspended' : ''
    return NextResponse.rewrite(url, { request: { headers: forwardHeaders(request) } })
  }

  const { pathname, search } = request.nextUrl
  if (isPlatformOnlyPath(pathname)) return rewriteNotFound(request, tenant.id)
  if (!isAdminPath(pathname)) {
    if (await publicRouteMissing(pathname, tenant.id)) return rewriteNotFound(request, tenant.id)
    return NextResponse.next({ request: { headers: forwardHeaders(request, tenant.id) } })
  }

  // Antes de copiar los headers: refreshSession actualiza la cookie de la request.
  const session = await refreshSession(request)
  const isNavigation = request.method === 'GET' || request.method === 'HEAD'
  if (!session.userId && isNavigation && !isOpenAdminPath(pathname)) {
    const url = request.nextUrl.clone()
    const target = new URL(loginUrl(pathname + search), url)
    url.pathname = target.pathname
    url.search = target.search
    return session.apply(NextResponse.redirect(url))
  }

  const headers = forwardHeaders(request, tenant.id)
  headers.set(ADMIN_PATH_HEADER, pathname + search)
  return session.apply(NextResponse.next({ request: { headers } }))
}

/**
 * ¿Responder 404 a esta ruta pública? Usa los códigos de rifas publicadas y los flags del cliente en caché
 * (60 s). Si con la caché la ruta no existe, se vuelve a consultar antes de responder 404 (una rifa recién
 * publicada funciona al momento), a lo más una vez cada `SITE_REFRESH_MIN_MS` por cliente. Si la base
 * falla, la request sigue y decide la página (`notFound()`).
 */
async function publicRouteMissing(pathname: string, tenantId: string): Promise<boolean> {
  if (!needsSiteCheck(pathname)) return false
  try {
    if (publicPathExists(pathname, await getTenantSite(tenantId))) return false
    return !publicPathExists(pathname, await getTenantSite(tenantId, SITE_REFRESH_MIN_MS))
  } catch (e) {
    console.error('[proxy] sitio del cliente:', e instanceof Error ? e.message : e)
    return false
  }
}

/**
 * Dominio de plataforma: no hay cliente (nunca `x-tenant-id`).
 * - `/` → landing (rewrite a `PLATFORM_LANDING`).
 * - `/super/**`: refresca la sesión; sin sesión, las navegaciones GET (salvo `/super/login`) van a
 *   `/super/login?next=`. La autorización real es `requireSuperadmin()`.
 * - Archivos de `public/` (`PUBLIC_FILES`) pasan; cualquier otra ruta con punto es 404.
 * - Todo lo demás (panel de cliente, páginas de rifa, APIs públicas, la landing por su ruta interna) → 404.
 */
async function platformProxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl
  if (pathname === '/') {
    const url = request.nextUrl.clone()
    url.pathname = PLATFORM_LANDING
    return NextResponse.rewrite(url, { request: { headers: forwardHeaders(request) } })
  }
  if (isSuperPath(pathname)) {
    const session = await refreshSession(request)
    const isNavigation = request.method === 'GET' || request.method === 'HEAD'
    if (!session.userId && isNavigation && !isOpenSuperPath(pathname)) {
      const url = request.nextUrl.clone()
      const target = new URL(superLoginUrl(pathname + search), url)
      url.pathname = target.pathname
      url.search = target.search
      return session.apply(NextResponse.redirect(url))
    }
    const headers = forwardHeaders(request)
    headers.set(SUPER_PATH_HEADER, pathname + search)
    return session.apply(NextResponse.next({ request: { headers } }))
  }
  if (PUBLIC_FILES.has(pathname)) return NextResponse.next({ request: { headers: forwardHeaders(request) } })
  return rewriteNotFound(request)
}

function rewriteNotFound(request: NextRequest, tenantId?: string) {
  const url = request.nextUrl.clone()
  url.pathname = NOT_FOUND_REWRITE
  url.search = ''
  return NextResponse.rewrite(url, { request: { headers: forwardHeaders(request, tenantId) } })
}

/** Headers para la app: nunca se confía en `x-tenant-id` / `x-admin-path` / `x-super-path` del navegador. */
function forwardHeaders(request: NextRequest, tenantId?: string): Headers {
  const headers = new Headers(request.headers)
  headers.delete(TENANT_HEADER)
  headers.delete(ADMIN_PATH_HEADER)
  headers.delete(SUPER_PATH_HEADER)
  if (tenantId) headers.set(TENANT_HEADER, tenantId)
  return headers
}

export const config = {
  // Corre en todo salvo los estáticos de Next y el favicon: así ninguna ruta (con punto,
  // `/apple-touch-icon.png`, archivos de `public/`…) llega a la app sin `x-tenant-id` resuelto
  // ni con uno enviado por el navegador. Los archivos de `public/` se sirven igual tras
  // `NextResponse.next()` para hosts conocidos. También se excluye `/_vercel/` (Web Analytics y Speed
  // Insights: `/_vercel/insights/*`, `/_vercel/speed-insights/*`): en el dominio de la plataforma el proxy los
  // reescribía a 404 y la landing no reportaba. Son rutas de Vercel, no de la app (no necesitan tenant).
  matcher: ['/((?!_next/static|_next/image|_vercel/|favicon\\.ico$).*)'],
}
