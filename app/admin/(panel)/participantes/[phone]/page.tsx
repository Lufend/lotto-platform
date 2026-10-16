import { Suspense } from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
import { requireMember } from '@/lib/admin/session'
import { PageHeader, PageSkeleton } from '@/components/admin/PageHeader'
import { ContactDetailView } from '@/components/admin/contacts/ContactDetailView'
import { getContactDetail } from '@/lib/admin/contacts'
import { tenantTimeZone } from '@/lib/admin/raffles'
import { getTenantConfig } from '@/lib/public-data'
import { loadPublicTenant } from '@/lib/tenant'
import { formatPhone } from '@/lib/domain/phone'
import { MX_STATES } from '@/lib/domain/states'

export const metadata: Metadata = { title: 'Participante' }

export default function Page({ params }: PageProps<'/admin/participantes/[phone]'>) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content params={params} />
    </Suspense>
  )
}

async function Content({ params }: { params: PageProps<'/admin/participantes/[phone]'>['params'] }) {
  const [member, { phone }] = await Promise.all([requireMember(['admin', 'superadmin']), params])
  if (!/^\d{10}$/.test(phone)) notFound()
  const [contact, timeZone, config, tenant] = await Promise.all([
    getContactDetail(member, phone),
    tenantTimeZone(member.tenantId),
    getTenantConfig(member.tenantId),
    loadPublicTenant(member.tenantId),
  ])
  if (!contact) notFound()
  const allowed = tenant.allowed_states ?? []
  const states = allowed.length > 0 ? allowed : [...MX_STATES]
  return (
    <>
      <Link href="/admin/participantes" className="mb-3 inline-flex items-center gap-1 text-sm text-neutral-600 hover:text-neutral-900">
        <ChevronLeft className="size-4" aria-hidden /> Participantes
      </Link>
      <PageHeader title={formatPhone(contact.phone, config.settings.phone_format)} description="Datos del participante, bloqueo e historial." />
      <ContactDetailView contact={contact} states={states} timeZone={timeZone} />
    </>
  )
}
