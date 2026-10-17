import Link from 'next/link'
import type { PanelRaffle } from '@/lib/admin/dashboard'

/** Selector de rifa: enlaces `<basePath>?rifa=<código>` (sin JS de cliente). */
export function RaffleSelector({
  raffles,
  currentId,
  basePath = '/admin',
}: {
  raffles: Pick<PanelRaffle, 'id' | 'code' | 'is_ready_for_sale'>[]
  currentId: string
  basePath?: string
}) {
  if (raffles.length < 2) return null
  return (
    <nav aria-label="Rifa" className="mb-6 flex flex-wrap gap-2">
      {raffles.map((r) => {
        const active = r.id === currentId
        return (
          <Link
            key={r.id}
            href={`${basePath}?rifa=${encodeURIComponent(r.code)}`}
            aria-current={active ? 'page' : undefined}
            className={`rounded-full border px-3 py-1.5 text-sm ${
              active ? 'border-brand bg-brand-soft font-semibold text-brand-text' : 'border-neutral-300 bg-white text-neutral-700 hover:border-neutral-400'
            }`}
          >
            {r.code}
            {!r.is_ready_for_sale ? <span className="ml-1.5 text-xs text-neutral-500">Oculta</span> : null}
          </Link>
        )
      })}
    </nav>
  )
}
