import { Suspense } from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Plus } from 'lucide-react'
import { requireSuperadmin } from '@/lib/super/session'
import { listTenants } from '@/lib/super/tenants'
import { parseTenantListParams } from '@/lib/super/tenant-form'
import { logApiError } from '@/lib/api/errors'
import { PageHeader, PageSkeleton } from '@/components/admin/PageHeader'
import { TenantsView } from '@/components/super/TenantsView'
import { Button } from '@/components/ui/button'

export const metadata: Metadata = { title: 'Clientes' }

export default function TenantsPage({ searchParams }: PageProps<'/super/clientes'>) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content searchParams={searchParams} />
    </Suspense>
  )
}

async function Content({ searchParams }: { searchParams: PageProps<'/super/clientes'>['searchParams'] }) {
  const [, sp] = await Promise.all([requireSuperadmin(), searchParams])
  const { q, status, page } = parseTenantListParams(sp)
  const list = await listTenants(q, status, page).catch((err) => {
    logApiError('super_list_tenants', err)
    return null
  })
  return (
    <>
      <PageHeader
        title="Clientes"
        description="Sitios de rifas de la plataforma: estado, dominios y ventas."
        actions={
          <Button asChild>
            <Link href="/super/clientes/nuevo">
              <Plus aria-hidden /> Nuevo cliente
            </Link>
          </Button>
        }
      />
      <TenantsView q={q} status={status} page={page} items={list?.items ?? null} total={list?.total ?? 0} />
    </>
  )
}
