import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireMember } from '@/lib/admin/session'
import { PageHeader, PageSkeleton } from '@/components/admin/PageHeader'
import { ContactsView } from '@/components/admin/contacts/ContactsView'
import { listContacts } from '@/lib/admin/contacts'
import { parseContactParams } from '@/lib/admin/contact-list'
import { getTenantConfig } from '@/lib/public-data'
import { logApiError } from '@/lib/api/errors'

export const metadata: Metadata = { title: 'Participantes' }

export default function Page({ searchParams }: PageProps<'/admin/participantes'>) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content searchParams={searchParams} />
    </Suspense>
  )
}

async function Content({ searchParams }: { searchParams: PageProps<'/admin/participantes'>['searchParams'] }) {
  const [member, sp] = await Promise.all([requireMember(['admin', 'superadmin']), searchParams])
  const { q, page } = parseContactParams(sp)
  const [list, config] = await Promise.all([
    listContacts(member, q, page).catch((err) => {
      logApiError('admin_list_contacts', err)
      return null
    }),
    getTenantConfig(member.tenantId),
  ])
  return (
    <>
      <PageHeader title="Participantes" description="Clientes que han apartado boletos: consulta su historial, edita sus datos o bloquéalos." />
      <ContactsView q={q} page={page} items={list?.items ?? null} total={list?.total ?? 0} phoneFormat={config.settings.phone_format} />
    </>
  )
}
