import type { PublicRaffle } from '@/lib/public-data'
import { getPaymentAccounts, getPricePackages, getReservationMinutes, getTenantConfig } from '@/lib/public-data'
import { getTenant } from '@/lib/tenant'
import { MX_STATES } from '@/lib/domain/states'
import { RaffleInfo } from './RaffleInfo'
import { TicketPicker, type PickerRaffle } from './TicketPicker'
import type { PayInfo } from './PayAndUpload'

/**
 * Lista de boletos (servidor): carga paquetes, settings, cuentas de pago y plazo de apartado, pinta la
 * información de la rifa y monta la isla cliente (TicketPicker) solo con datos planos que necesita.
 */
export async function RaffleList({ raffle, source = null }: { raffle: PublicRaffle; source?: 't' | 'f' | 'n' | 'v' | null }) {
  const tenant = await getTenant()
  const [packages, config, accounts, reservationMinutes] = await Promise.all([
    getPricePackages(raffle.id),
    getTenantConfig(tenant.id),
    raffle.is_free ? [] : getPaymentAccounts(tenant.id),
    raffle.is_free ? null : getReservationMinutes(tenant.id, raffle.id),
  ])
  const pay: PayInfo = {
    accounts: accounts.map(({ id, type, bank, holder_name, number, clabe, account, address, note }) => ({
      id, type, bank, holder_name, number, clabe, account, address, note,
    })),
    warning: tenant.payment_warning_text,
    reservationMinutes,
    proofUploadEnabled: config.settings.proof_upload_enabled,
  }
  const picker: PickerRaffle = {
    id: raffle.id,
    code: raffle.code,
    total_tickets: raffle.total_tickets,
    digits: raffle.digits,
    start_from: raffle.start_from,
    is_sign: raffle.is_sign,
    is_free: raffle.is_free,
    show_taken: raffle.show_taken,
    max_per_reservation: raffle.max_per_reservation,
    opportunity_type: raffle.opportunity_type,
    opportunity_offsets: raffle.opportunity_offsets ?? [],
  }
  return (
    <main className="flex flex-1 flex-col gap-4 px-4 pb-6">
      <RaffleInfo raffle={raffle} packages={packages} whatsappChannelUrl={tenant.whatsapp_channel_url} />
      <TicketPicker
        raffle={picker}
        packages={packages}
        showOpportunitiesInMachine={config.settings.show_opportunities_in_machine}
        showFolio={config.settings.show_folio}
        pay={pay}
        source={source}
        allowedStates={tenant.allowed_states?.length ? tenant.allowed_states : MX_STATES}
      />
    </main>
  )
}
