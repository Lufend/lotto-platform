import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireMember } from '@/lib/admin/session'
import { listTenantSellers, tenantTimeZone } from '@/lib/admin/raffles'
import { emptyRaffle } from '@/lib/admin/schemas'
import { PageHeader, PageSkeleton } from '@/components/admin/PageHeader'
import { RaffleEditor } from '@/components/admin/raffles/RaffleEditor'

export const metadata: Metadata = { title: 'Nueva rifa' }

export default function NewRafflePage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  const member = await requireMember(['admin', 'superadmin'])
  const [sellers, timeZone] = await Promise.all([listTenantSellers(member.tenantId), tenantTimeZone(member.tenantId)])
  return (
    <>
      <PageHeader title="Nueva rifa" />
      <RaffleEditor initial={emptyRaffle()} hasTickets={false} sellers={sellers} timeZone={timeZone} />
    </>
  )
}
