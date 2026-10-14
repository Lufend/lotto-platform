import type { PublicRaffle } from '@/lib/public-data'

/** Marcador de posición: la Task 10 reemplaza este cuerpo por el verificador de boletos. */
export function Verifier({ raffle }: { raffle: PublicRaffle }) {
  return (
    <main className="flex flex-1 flex-col gap-2 px-4 text-center">
      <h1 className="text-2xl font-bold uppercase text-brand">{raffle.title}</h1>
      <p className="text-sm text-neutral-600">verificador</p>
    </main>
  )
}
