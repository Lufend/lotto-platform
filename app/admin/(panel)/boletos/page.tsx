import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireMember } from '@/lib/admin/session'
import { PageHeader, PageSkeleton } from '@/components/admin/PageHeader'
import { RaffleSelector } from '@/components/admin/dashboard/RaffleSelector'
import { TicketsView } from '@/components/admin/tickets/TicketsView'
import { listTickets, listTicketsRaffles, type TicketPage, type TicketsRaffle } from '@/lib/admin/tickets'
import { listTenantSellers, tenantTimeZone } from '@/lib/admin/raffles'
import { PAGE_SIZE, parseTicketParams, ticketQuery } from '@/lib/admin/ticket-list'
import { logApiError } from '@/lib/api/errors'
import { getTenantConfig, pickCurrentRaffle } from '@/lib/public-data'
import { loadPublicTenant } from '@/lib/tenant'
import { MX_STATES } from '@/lib/domain/states'

export const metadata: Metadata = { title: 'Boletos' }

export default function TicketsPage({ searchParams }: PageProps<'/admin/boletos'>) {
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

async function Content({ searchParams }: { searchParams: PageProps<'/admin/boletos'>['searchParams'] }) {
  const [member, sp] = await Promise.all([requireMember(), searchParams])
  const isSeller = member.role === 'seller'
  const header = (
    <PageHeader
      title="Boletos"
      description={isSeller ? 'Los boletos que tienes asignados.' : 'Busca, aparta, cobra y libera boletos.'}
    />
  )

  let raffles: TicketsRaffle[]
  try {
    raffles = await listTicketsRaffles(member.tenantId)
  } catch (err) {
    logApiError('admin_tickets_raffles', err)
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

  const { filters, page, rifa } = parseTicketParams(sp)
  const code = rifa?.toLowerCase()
  const raffle = (code && raffles.find((r) => r.code.toLowerCase() === code)) || pickCurrentRaffle(raffles, new Date()) || raffles[0]

  const [list, sellers, timeZone, config, tenant] = await Promise.all([
    listTickets(raffle.id, filters, (page - 1) * PAGE_SIZE, PAGE_SIZE).catch((err): TicketPage | null => {
      logApiError('admin_list_tickets', err)
      return null
    }),
    isSeller ? Promise.resolve([]) : listTenantSellers(member.tenantId),
    tenantTimeZone(member.tenantId),
    getTenantConfig(member.tenantId),
    loadPublicTenant(member.tenantId),
  ])
  // Con estados permitidos en el cliente, el apartado exige uno de ellos (lo valida la RPC).
  const stateRequired = (tenant.allowed_states?.length ?? 0) > 0
  const states = stateRequired ? tenant.allowed_states : [...MX_STATES]

  return (
    <>
      {header}
      <RaffleSelector raffles={raffles} currentId={raffle.id} basePath="/admin/boletos" />
      {list ? (
        <TicketsView
          // Cambiar de rifa, filtros o página reinicia la selección (estado del cliente).
          key={ticketQuery(raffle.code, filters, page)}
          raffle={raffle}
          role={member.role}
          items={list.items}
          total={list.total}
          page={page}
          filters={filters}
          sellers={sellers.map((s) => ({ id: s.id, name: s.name }))}
          timeZone={timeZone}
          phoneFormat={config.settings.phone_format}
          states={states}
          stateRequired={stateRequired}
        />
      ) : (
        <Notice>No se pudieron cargar los boletos. Intenta de nuevo en unos minutos.</Notice>
      )}
    </>
  )
}
