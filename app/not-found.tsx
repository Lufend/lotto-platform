import { Suspense } from 'react'
import type { Metadata } from 'next'
import { headers } from 'next/headers'
import Link from 'next/link'
import { getTenant, TENANT_HEADER } from '@/lib/tenant'
import { ADMIN_PATH_HEADER } from '@/lib/admin/paths'
import { PublicChrome } from '@/components/public/PublicChrome'

/** Request del sitio público de un cliente: trae `x-tenant-id` y no es del panel (`x-admin-path`). */
async function isPublicSiteRequest(): Promise<boolean> {
  const h = await headers()
  return Boolean(h.get(TENANT_HEADER)) && !h.get(ADMIN_PATH_HEADER)
}

/** `<title>` = nombre del cliente si la request lo trae (como el layout `(public)`). */
export async function generateMetadata(): Promise<Metadata> {
  if (!(await isPublicSiteRequest())) return {}
  return { title: (await getTenant()).name }
}

function Message() {
  return (
    <main className="mx-auto flex min-h-[50dvh] max-w-[520px] flex-1 flex-col items-center justify-center gap-4 px-4 text-center">
      <h1 className="text-2xl font-semibold">Página no encontrada</h1>
      <p className="text-sm opacity-70">La página que buscas no existe o ya no está disponible.</p>
      <Link href="/" className="rounded-lg bg-brand px-5 py-2 text-sm font-medium text-brand-contrast">
        Volver al inicio
      </Link>
    </main>
  )
}

/** En el sitio público de un cliente: el mensaje dentro del marco del sitio (tema, encabezado, pie). */
async function TenantAware() {
  if (!(await isPublicSiteRequest())) return <Message />
  return (
    <PublicChrome>
      <Message />
    </PublicChrome>
  )
}

/**
 * 404 de la app. El proxy responde los 404 de rutas públicas (rifa o página inexistente, `/ruleta` no
 * pública, rutas de plataforma) con un rewrite a una ruta sin coincidencia: Next fija el status 404 antes
 * de renderizar, y esta página muestra el tema del cliente si la request es de su sitio público (en el panel
 * y la plataforma, solo el mensaje).
 */
export default function NotFound() {
  return (
    <Suspense fallback={null}>
      <TenantAware />
    </Suspense>
  )
}
