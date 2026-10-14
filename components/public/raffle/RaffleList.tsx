import type { PublicRaffle } from '@/lib/public-data'

/** Marcador de posición: la Task 8 reemplaza este cuerpo por la cuadrícula de boletos. */
export function RaffleList({ raffle, source = null }: { raffle: PublicRaffle; source?: 't' | 'f' | 'n' | 'v' | null }) {
  return (
    <main className="flex flex-1 flex-col gap-2 px-4 text-center" data-source={source ?? undefined}>
      <h1 className="text-2xl font-bold uppercase text-brand">{raffle.title}</h1>
      <p className="text-sm text-neutral-600">lista</p>
    </main>
  )
}
