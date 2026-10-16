import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireMember } from '@/lib/admin/session'
import { PageHeader, PageSkeleton } from '@/components/admin/PageHeader'
import { RaffleSelector } from '@/components/admin/dashboard/RaffleSelector'
import { RouletteView } from '@/components/admin/roulette/RouletteView'
import { DrawHistory } from '@/components/admin/roulette/DrawHistory'
import { listDraws, listRouletteRaffles, type DrawRow, type RouletteRaffle } from '@/lib/admin/roulette'
import { tenantTimeZone } from '@/lib/admin/raffles'
import { logApiError } from '@/lib/api/errors'
import { getTenantConfig, pickCurrentRaffle } from '@/lib/public-data'

export const metadata: Metadata = { title: 'Ruleta y ganadores' }

export default function RoulettePage({ searchParams }: PageProps<'/admin/ruleta'>) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content searchParams={searchParams} />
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

async function Content({ searchParams }: { searchParams: PageProps<'/admin/ruleta'>['searchParams'] }) {
  const [member, sp] = await Promise.all([requireMember(['admin', 'superadmin']), searchParams])
  const header = (
    <PageHeader title="Ruleta y ganadores" description="Gira la ruleta entre los boletos pagados y registra al ganador de la rifa." />
  )

  let raffles: RouletteRaffle[]
  try {
    raffles = await listRouletteRaffles(member.tenantId)
  } catch (err) {
    logApiError('admin_roulette_raffles', err)
    return (
      <>
        {header}
        <Notice>No se pudieron cargar las rifas. Intenta de nuevo en unos minutos.</Notice>
      </>
    )
  }
  if (raffles.length === 0) {
    return (
      <>
        {header}
        <Notice>Todavía no hay rifas.</Notice>
      </>
    )
  }

  const rifa = typeof sp.rifa === 'string' ? sp.rifa.toLowerCase() : null
  const raffle = (rifa && raffles.find((r) => r.code.toLowerCase() === rifa)) || pickCurrentRaffle(raffles, new Date()) || raffles[0]

  const [draws, timeZone, config] = await Promise.all([
    listDraws(member.tenantId, raffle.id).catch((err): DrawRow[] | null => {
      logApiError('admin_roulette_draws', err)
      return null
    }),
    tenantTimeZone(member.tenantId),
    getTenantConfig(member.tenantId),
  ])
  const phoneFormat = config.settings.phone_format

  return (
    <>
      {header}
      <RaffleSelector raffles={raffles} currentId={raffle.id} basePath="/admin/ruleta" />
      {/* Cambiar de rifa reinicia la rueda, el resultado y la búsqueda (estado del cliente). */}
      <RouletteView key={raffle.id} raffle={raffle} phoneFormat={phoneFormat} />
      {draws ? (
        <DrawHistory draws={draws} digits={raffle.digits} timeZone={timeZone} phoneFormat={phoneFormat} />
      ) : (
        <Notice>No se pudo cargar el historial de giros. Intenta de nuevo en unos minutos.</Notice>
      )}
    </>
  )
}
