import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireMember } from '@/lib/admin/session'
import { loadMembers, loadSellers } from '@/lib/admin/settings-lists'
import { UsersManager } from '@/components/admin/settings/UsersManager'
import { PageSkeleton } from '@/components/admin/PageHeader'

export const metadata: Metadata = { title: 'Configuración · Usuarios' }

export default function SettingsListPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  const member = await requireMember(['admin', 'superadmin'])
  const [members, sellers] = await Promise.all([loadMembers(member.tenantId), loadSellers(member.tenantId)])
  return <UsersManager members={members} sellers={sellers} currentUserId={member.userId} />
}
