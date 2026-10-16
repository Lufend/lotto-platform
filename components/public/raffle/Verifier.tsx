import type { PublicRaffle } from '@/lib/public-data'
import { getTenantConfig } from '@/lib/public-data'
import { getTenant } from '@/lib/tenant'
import type { TicketFlags, TicketRaffle } from './TicketCard'
import { VerifierSearch } from './VerifierSearch'

/** Rifa → datos planos para las islas cliente del verificador y del boleto. */
export function ticketRaffle(raffle: PublicRaffle): TicketRaffle {
  return {
    id: raffle.id,
    code: raffle.code,
    title: raffle.title,
    digits: raffle.digits,
    start_from: raffle.start_from,
    total_tickets: raffle.total_tickets,
    is_sign: raffle.is_sign,
    ticket_prize_image: raffle.ticket_prize_image,
    opportunity_type: raffle.opportunity_type,
    opportunity_offsets: raffle.opportunity_offsets ?? [],
  }
}

/** Settings del cliente que usan la tarjeta del boleto y el verificador. */
export async function ticketFlags(): Promise<TicketFlags> {
  const tenant = await getTenant()
  const { settings } = await getTenantConfig(tenant.id)
  return {
    unpaidLabel: settings.unpaid_label,
    proofUploadEnabled: settings.proof_upload_enabled,
    hideReservationDate: settings.hide_reservation_date_on_ticket,
    timeZone: settings.reservation_date_timezone ?? 'America/Mexico_City',
  }
}

/** Verificador de boletos (servidor): carga settings y monta la isla de búsqueda. */
export async function Verifier({ raffle, initialQuery = '' }: { raffle: PublicRaffle; initialQuery?: string }) {
  const flags = await ticketFlags()
  return (
    <main className="flex flex-1 flex-col gap-4 px-4 pb-6">
      <header className="flex flex-col gap-1 text-center">
        <h1 className="text-2xl font-bold uppercase text-brand-text">Verificador de boletos</h1>
        <p className="text-sm font-semibold uppercase text-neutral-600">{raffle.title}</p>
      </header>
      <VerifierSearch raffle={ticketRaffle(raffle)} flags={flags} initialQuery={initialQuery.slice(0, 40)} />
    </main>
  )
}
