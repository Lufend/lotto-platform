import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireMember } from '@/lib/admin/session'
import { loadTenantEditable } from '@/lib/admin/tenant-config'
import { PageSkeleton } from '@/components/admin/PageHeader'
import { ContentForm } from '@/components/admin/settings/ContentForm'

export const metadata: Metadata = { title: 'Configuración · Contenido' }

export default function ContentPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  const member = await requireMember(['admin', 'superadmin'])
  const t = await loadTenantEditable(member.tenantId)
  return (
    <ContentForm
      initial={{
        phone_country_code: t.phone_country_code,
        primary_phone: t.primary_phone ?? '',
        facebook_id: t.facebook_id ?? '',
        instagram_id: t.instagram_id ?? '',
        whatsapp_channel_url: t.whatsapp_channel_url ?? '',
        payment_warning_text: t.payment_warning_text ?? '',
        faq: t.faq,
        privacy_notice_html: t.privacy_notice_html ?? '',
        allowed_states: t.allowed_states,
      }}
    />
  )
}
