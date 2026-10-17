import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireMember } from '@/lib/admin/session'
import { loadTenantEditable } from '@/lib/admin/tenant-config'
import { PageSkeleton } from '@/components/admin/PageHeader'
import { OptionsForm } from '@/components/admin/settings/OptionsForm'

export const metadata: Metadata = { title: 'Configuración · Opciones' }

export default function OptionsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  const member = await requireMember(['admin', 'superadmin'])
  const tenant = await loadTenantEditable(member.tenantId)
  return <OptionsForm initial={tenant.settings} invalidKeys={tenant.invalidSettings} />
}
