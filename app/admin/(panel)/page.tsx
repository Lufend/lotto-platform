import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireMember } from '@/lib/admin/session'
import { PageHeader, PageSkeleton } from '@/components/admin/PageHeader'
import { listPanelRaffles, loadDashboard } from '@/lib/admin/dashboard'
import { pickCurrentRaffle } from '@/lib/public-data'
import { DashboardView } from '@/components/admin/dashboard/DashboardView'
import { RaffleSelector } from '@/components/admin/dashboard/RaffleSelector'

export const metadata: Metadata = { title: 'Inicio' }

export default function AdminHomePage({ searchParams }: PageProps<'/admin'>) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Home searchParams={searchParams} />
    </Suspense>
  )
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div role="alert" className="rounded-xl border border-neutral-300 bg-white p-8 text-center text-sm text-neutral-600">
      {children}
    </div>
  )
}

async function Home({ searchParams }: { searchParams: PageProps<'/admin'>['searchParams'] }) {
  const [member, sp] = await Promise.all([requireMember(), searchParams])
  const isSeller = member.role === 'seller'
  const title = isSeller ? 'Tus números' : 'Inicio'
  const raffles = await listPanelRaffles(member.tenantId)

  if (!raffles) {
    return (
      <>
        <PageHeader title={title} />
        <Notice>No se pudieron cargar las rifas. Intenta de nuevo en unos minutos.</Notice>
      </>
    )
  }
  if (raffles.length === 0) {
    return (
      <>
        <PageHeader title={title} />
        <Notice>Todavía no hay rifas.</Notice>
      </>
    )
  }

  const now = new Date()
  const code = typeof sp.rifa === 'string' ? sp.rifa.toLowerCase() : null
  const raffle = (code && raffles.find((r) => r.code.toLowerCase() === code)) || pickCurrentRaffle(raffles, now) || raffles[0]
  const data = await loadDashboard(raffle.id)

  return (
    <>
      <PageHeader title={title} description={isSeller ? 'Resumen de los boletos que tienes asignados.' : 'Resumen de ventas de tus rifas.'} />
      <RaffleSelector raffles={raffles} currentId={raffle.id} />
      {data ? (
        <DashboardView raffle={raffle} data={data} role={member.role} now={now} />
      ) : (
        <Notice>No se pudieron cargar los indicadores. Intenta de nuevo en unos minutos.</Notice>
      )}
    </>
  )
}
