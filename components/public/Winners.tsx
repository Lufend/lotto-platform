import type { PublicWinner } from '@/lib/public-data'
import { winnerBannerText } from '@/lib/domain/roulette'

/** Banner sobre el título de la lista: "GANADOR: 01234 — JUA*** PÉR***" (nombre ya enmascarado en BD). */
export function WinnerBanner({ ticket, name }: { ticket: string; name: string | null }) {
  return (
    <p
      role="status"
      aria-label="Ganador de la rifa"
      className="rounded-xl border-2 border-brand bg-brand px-4 py-3 text-center text-base font-extrabold uppercase tracking-wide text-brand-contrast shadow-sm"
    >
      {winnerBannerText(ticket, name)}
    </p>
  )
}

/** Sección "GANADORES" del inicio: una tarjeta por rifa con ganador registrado. */
export function Winners({ winners }: { winners: PublicWinner[] }) {
  if (!winners.length) return null
  return (
    <section aria-labelledby="winners-title" className="flex flex-col gap-3 px-4">
      <h2 id="winners-title" className="text-center text-lg font-bold uppercase text-brand-text">
        GANADORES
      </h2>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {winners.map((w) => (
          <li key={w.id} aria-label={`Ganador de ${w.title}`} className="flex flex-col overflow-hidden rounded-2xl border-2 border-brand/30 bg-white shadow-sm">
            {w.image ? (
              // eslint-disable-next-line @next/next/no-img-element -- imagen en dominio externo configurable por cliente
              <img src={w.image} alt={`Ganador de ${w.title}`} className="aspect-square w-full object-cover" loading="lazy" />
            ) : null}
            <div className="flex flex-col gap-1 p-3 text-center">
              <p className="text-sm font-bold uppercase text-neutral-900">{w.title}</p>
              <p className="text-2xl font-extrabold tabular-nums text-brand-text">{w.winner_ticket}</p>
              {w.winner_name ? <p className="text-sm font-semibold uppercase text-neutral-700">{w.winner_name}</p> : null}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
