import type { PublicRaffle } from '@/lib/public-data'
import { TicketDownload } from './TicketDownload'
import { ticketFlags, ticketRaffle } from './Verifier'

/** Boleto digital `/{code}-boleto?n=` (servidor): sin número pide uno; con número monta la isla. */
export async function TicketView({ raffle, number }: { raffle: PublicRaffle; number: number | null }) {
  if (number === null) {
    return (
      <main className="flex flex-1 flex-col gap-4 px-4 pb-6">
        <header className="flex flex-col gap-1 text-center">
          <h1 className="text-2xl font-bold uppercase text-brand-text">Ingresa un número de boleto</h1>
          <p className="text-sm font-semibold uppercase text-neutral-600">{raffle.title}</p>
        </header>
        <form method="get" action={`/${raffle.code}-boleto`} className="flex flex-col gap-2">
          <label htmlFor="ticket-n" className="text-sm font-semibold uppercase">
            Número de boleto
          </label>
          <div className="flex gap-2">
            <input
              id="ticket-n"
              name="n"
              type="text"
              inputMode="numeric"
              pattern="[0-9]+"
              maxLength={9}
              required
              className="min-w-0 flex-1 rounded-xl border-2 border-neutral-300 bg-white px-3 py-2 text-base text-neutral-900"
            />
            <button
              type="submit"
              className="rounded-xl border-2 border-brand bg-brand px-4 py-2 text-base font-bold uppercase text-brand-contrast"
            >
              VER BOLETO
            </button>
          </div>
        </form>
      </main>
    )
  }
  const flags = await ticketFlags()
  return (
    <main className="flex flex-1 flex-col gap-4 px-4 pb-6">
      <TicketDownload key={number} raffle={ticketRaffle(raffle)} flags={flags} number={number} />
    </main>
  )
}
