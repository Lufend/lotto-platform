import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireMember } from '@/lib/admin/session'
import { loadMessageSample, loadTenantEditable } from '@/lib/admin/tenant-config'
import { PageSkeleton } from '@/components/admin/PageHeader'
import { MessagesForm } from '@/components/admin/settings/MessagesForm'

export const metadata: Metadata = { title: 'Configuración · Mensajes' }

export default function MessagesPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  const member = await requireMember(['admin', 'superadmin'])
  const [t, sample] = await Promise.all([loadTenantEditable(member.tenantId), loadMessageSample(member.tenantId)])
  const { show_folio, phone_format, reservation_date_timezone } = t.settings
  return <MessagesForm initial={t.templates} sample={sample} settings={{ show_folio, phone_format, reservation_date_timezone }} />
}
