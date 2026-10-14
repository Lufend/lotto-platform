import { NextResponse, type NextRequest } from 'next/server'
import { hostToLookup, TENANT_HEADER } from '@/lib/tenant'
import { resolveTenant } from '@/lib/tenant-resolver'

/**
 * Resolución del cliente por dominio (spec §2.1). Next 16: `proxy.ts` (antes `middleware.ts`).
 * - Inyecta `x-tenant-id` en la request (lo lee `getTenant()`).
 * - Host desconocido → rewrite a `/not-configured`; cliente suspendido → `/not-configured?m=suspended`.
 */
export async function proxy(request: NextRequest) {
  const requestHeaders = new Headers(request.headers)
  // Nunca confiar en un x-tenant-id enviado por el navegador.
  requestHeaders.delete(TENANT_HEADER)

  const host = request.headers.get('host') ?? request.nextUrl.host
  const lookup = hostToLookup(host, request.nextUrl.searchParams, process.env.PLATFORM_DOMAIN ?? '')

  // El dominio de plataforma (landing y /super) llega en planes posteriores; mientras tanto
  // no tiene cliente asociado y se trata como sitio no configurado.
  const tenant = lookup.kind === 'platform' ? null : await resolveTenant(lookup)
  if (!tenant || tenant.status === 'suspended') {
    const url = request.nextUrl.clone()
    url.pathname = '/not-configured'
    url.search = tenant ? '?m=suspended' : ''
    return NextResponse.rewrite(url, { request: { headers: requestHeaders } })
  }

  requestHeaders.set(TENANT_HEADER, tenant.id)
  return NextResponse.next({ request: { headers: requestHeaders } })
}

export const config = {
  // Corre en todas las rutas (incluidas las que llevan punto, p. ej. `/boleto.v2`) para que
  // ningún `x-tenant-id` enviado por el navegador llegue a la app. Solo se excluyen
  // estáticos de Next y archivos de `public/` con extensiones de asset conocidas.
  matcher: [
    '/((?!_next/static|_next/image|favicon\\.ico$|.*\\.(?:png|jpe?g|gif|svg|webp|avif|ico|css|js|map|woff2?|ttf)$).*)',
  ],
}
