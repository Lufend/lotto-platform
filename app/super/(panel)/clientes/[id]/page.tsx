import { Suspense } from 'react'
import type { Metadata } from 'next'
import { headers } from 'next/headers'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
import { z } from 'zod'
import { requireSuperadmin } from '@/lib/super/session'
import { getTenantDetail } from '@/lib/super/tenants'
import { tenantSiteUrl } from '@/lib/super/tenant-detail'
import { requestHost } from '@/lib/tenant'
import { logApiError } from '@/lib/api/errors'
import { PageSkeleton } from '@/components/admin/PageHeader'
import { TenantDetailView } from '@/components/super/TenantDetailView'

export const metadata: Metadata = { title: 'Cliente' }

export default function TenantDetailPage({ params }: PageProps<'/super/clientes/[id]'>) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content params={params} />
    </Suspense>
  )
}

async function Content({ params }: { params: PageProps<'/super/clientes/[id]'>['params'] }) {
  const [, { id }] = await Promise.all([requireSuperadmin(), params])
  if (!z.uuid().safeParse(id).success) notFound()
  const tenant = await getTenantDetail(id).catch((err) => {
    logApiError('super_get_tenant', err)
    return undefined
  })
  if (tenant === null) notFound()

  const back = (
    <Link href="/super/clientes" className="mb-3 inline-flex items-center gap-1 text-sm text-neutral-600 hover:text-neutral-900">
      <ChevronLeft className="size-4" aria-hidden /> Clientes
    </Link>
  )
  if (tenant === undefined) {
    return (
      <>
        {back}
        <div role="alert" className="rounded-xl border border-neutral-300 bg-white p-8 text-center text-sm text-neutral-600">
          No se pudo cargar el cliente. Intenta de nuevo en unos minutos.
        </div>
      </>
    )
  }

  const h = await headers()
  const host = requestHost(h.get('host') ?? '', h.get('x-forwarded-host'))
  const primary = tenant.domains.find((d) => d.is_primary) ?? tenant.domains[0]
  const siteUrl = primary ? tenantSiteUrl(primary.domain, host) : null
  return (
    <>
      {back}
      <TenantDetailView tenant={tenant} siteUrl={siteUrl} panelUrl={siteUrl ? `${siteUrl}admin` : null} />
    </>
  )
}
