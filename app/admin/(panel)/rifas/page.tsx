import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireMember } from '@/lib/admin/session'
import { ComingSoon, PageSkeleton } from '@/components/admin/PageHeader'

export const metadata: Metadata = { title: 'Rifas' }

// Marcador: la tarea correspondiente del plan 3 reemplaza esta página.
export default function Page() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  await requireMember(['admin', 'superadmin'])
  return <ComingSoon title="Rifas" />
}
