import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireMember } from '@/lib/admin/session'
import { loadCovers, loadRaffleOptions } from '@/lib/admin/settings-lists'
import { CoversManager } from '@/components/admin/settings/CoversManager'
import { PageSkeleton } from '@/components/admin/PageHeader'

export const metadata: Metadata = { title: 'Configuración · Portadas' }

export default function SettingsListPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  const member = await requireMember(['admin', 'superadmin'])
  const [covers, raffles] = await Promise.all([loadCovers(member.tenantId), loadRaffleOptions(member.tenantId)])
  return <CoversManager covers={covers} raffles={raffles} />
}
