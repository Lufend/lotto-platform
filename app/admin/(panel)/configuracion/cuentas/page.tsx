import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireMember } from '@/lib/admin/session'
import { loadAccounts } from '@/lib/admin/settings-lists'
import { AccountsManager } from '@/components/admin/settings/AccountsManager'
import { PageSkeleton } from '@/components/admin/PageHeader'

export const metadata: Metadata = { title: 'Configuración · Cuentas' }

export default function SettingsListPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  const member = await requireMember(['admin', 'superadmin'])
  return <AccountsManager accounts={await loadAccounts(member.tenantId)} />
}
