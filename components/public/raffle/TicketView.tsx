import type { PublicRaffle } from '@/lib/public-data'

/** Marcador de posición: la Task 10 reemplaza este cuerpo por el boleto. */
export function TicketView({ raffle, number }: { raffle: PublicRaffle; number: number | null }) {
  return (
    <main className="flex flex-1 flex-col gap-2 px-4 text-center">
      <h1 className="text-2xl font-bold uppercase text-brand">{raffle.title}</h1>
      <p className="text-sm text-neutral-600">boleto{number !== null ? ` ${number}` : ''}</p>
    </main>
  )
}
