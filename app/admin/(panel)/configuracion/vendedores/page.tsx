import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireMember } from '@/lib/admin/session'
import { loadSellers } from '@/lib/admin/settings-lists'
import { SellersManager } from '@/components/admin/settings/SellersManager'
import { PageSkeleton } from '@/components/admin/PageHeader'

export const metadata: Metadata = { title: 'Configuración · Vendedores' }

export default function SettingsListPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  const member = await requireMember(['admin', 'superadmin'])
  return <SellersManager sellers={await loadSellers(member.tenantId)} />
}
