import { NextResponse, type NextRequest } from 'next/server'
import { hostToLookup, requestHost, TENANT_HEADER } from '@/lib/tenant'
import { resolveTenant } from '@/lib/tenant-resolver'
import { refreshSession } from '@/lib/supabase/proxy'
import { ADMIN_PATH_HEADER, isAdminPath, isOpenAdminPath, loginUrl } from '@/lib/admin/paths'

/**
 * Resolución del cliente por dominio (spec §2.1). Next 16: `proxy.ts` (antes `middleware.ts`).
 * - Inyecta `x-tenant-id` en la request (lo lee `getTenant()`).
 * - Host desconocido → rewrite a `/not-configured`; cliente suspendido → `/not-configured?m=suspended`.
 * - Panel (`/admin/**`): refresca la sesión de Supabase (cookies) y, sin sesión, manda las
 *   navegaciones GET al login con `next`. La autorización real (membresía y rol) es `requireMember()`.
 */
export async function proxy(request: NextRequest) {
  const host = requestHost(request.headers.get('host') ?? request.nextUrl.host, request.headers.get('x-forwarded-host'))
  const lookup = hostToLookup(host, request.nextUrl.searchParams, process.env.PLATFORM_DOMAIN ?? '')

  // El dominio de plataforma (landing y /super) llega en planes posteriores; mientras tanto
  // no tiene cliente asociado y se trata como sitio no configurado.
  const tenant = lookup.kind === 'platform' ? null : await resolveTenant(lookup)
  if (!tenant || tenant.status === 'suspended') {
    const url = request.nextUrl.clone()
    url.pathname = '/not-configured'
    url.search = tenant ? '?m=suspended' : ''
    return NextResponse.rewrite(url, { request: { headers: forwardHeaders(request) } })
  }

  const { pathname, search } = request.nextUrl
  if (!isAdminPath(pathname)) {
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

/** Headers para la app: nunca se confía en `x-tenant-id` / `x-admin-path` enviados por el navegador. */
function forwardHeaders(request: NextRequest, tenantId?: string): Headers {
  const headers = new Headers(request.headers)
  headers.delete(TENANT_HEADER)
  headers.delete(ADMIN_PATH_HEADER)
  if (tenantId) headers.set(TENANT_HEADER, tenantId)
  return headers
}

export const config = {
  // Corre en todo salvo los estáticos de Next y el favicon: así ninguna ruta (con punto,
  // `/apple-touch-icon.png`, archivos de `public/`…) llega a la app sin `x-tenant-id` resuelto
  // ni con uno enviado por el navegador. Los archivos de `public/` se sirven igual tras
  // `NextResponse.next()` para hosts conocidos.
  matcher: ['/((?!_next/static|_next/image|favicon\\.ico$).*)'],
}
