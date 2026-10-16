import { Suspense } from 'react'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { requireMember } from '@/lib/admin/session'
import { loadRaffleEditor } from '@/lib/admin/raffles'
import { PageHeader, PageSkeleton } from '@/components/admin/PageHeader'
import { RaffleEditor } from '@/components/admin/raffles/RaffleEditor'

export const metadata: Metadata = { title: 'Editar rifa' }

export default function EditRafflePage({ params, searchParams }: PageProps<'/admin/rifas/[id]'>) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content params={params} searchParams={searchParams} />
    </Suspense>
  )
}

async function Content({ params, searchParams }: Pick<PageProps<'/admin/rifas/[id]'>, 'params' | 'searchParams'>) {
  const member = await requireMember(['admin', 'superadmin'])
  const [{ id }, sp] = await Promise.all([params, searchParams])
  const data = await loadRaffleEditor(member.tenantId, id)
  if (!data) notFound()
  const notice =
    sp.creada === '1'
      ? sp.vendedores === 'error'
        ? 'Rifa creada, pero no se pudieron asignar los vendedores. Revísalos en Opciones.'
        : 'Rifa creada.'
      : null
  return (
    <>
      <PageHeader title={`Rifa ${data.raffle.code}`} description={data.raffle.title} />
      {/* key: al cambiar de rifa se reinicia el estado del formulario. */}
      <RaffleEditor
        key={data.raffle.id}
        initial={data.raffle}
        hasTickets={data.hasTickets}
        sellers={data.sellers}
        timeZone={data.timeZone}
        notice={notice}
      />
    </>
  )
}
