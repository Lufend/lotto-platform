import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireMember } from '@/lib/admin/session'
import { loadTenantEditable } from '@/lib/admin/tenant-config'
import { PageSkeleton } from '@/components/admin/PageHeader'
import { BrandForm } from '@/components/admin/settings/BrandForm'

export const metadata: Metadata = { title: 'Configuración · Marca' }

export default function BrandPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  const member = await requireMember(['admin', 'superadmin'])
  const t = await loadTenantEditable(member.tenantId)
  return <BrandForm initial={{ name: t.name, logo_url: t.logo_url, brand_color: t.brand_color, invert_color: t.invert_color }} />
}
