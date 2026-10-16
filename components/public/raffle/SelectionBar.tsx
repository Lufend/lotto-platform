'use client'

import { formatNumber } from '@/lib/domain/opportunities'
import { priceLine, type Selection, type SelectionSummary } from '@/lib/domain/selection'

const MAX_CHIPS = 30

type Props = {
  selection: Selection
  summary: SelectionSummary
  digits: number
  isFree: boolean
  showOpportunities: boolean
  onRemove: (n: number) => void
  onReserve: (selection: Selection) => void
}

/** Barra fija sobre la TrustBar: chips con ✕, oportunidades, precio y botón APARTAR. */
export function SelectionBar({ selection, summary, digits, isFree, showOpportunities, onRemove, onReserve }: Props) {
  if (selection.length === 0) return null
  const sorted = [...selection].sort((a, b) => a - b)
  const visible = sorted.slice(0, MAX_CHIPS)
  const hidden = sorted.length - visible.length
  const extras = showOpportunities ? sorted.filter((n) => summary.extras[n]?.length) : []
  return (
    <section
      aria-label="Tu selección"
      className="fixed inset-x-0 bottom-[72px] z-[45] flex justify-center px-3"
    >
      <div className="flex w-full max-w-[496px] flex-col gap-2 rounded-2xl border-2 border-brand bg-white p-3 text-neutral-900 shadow-2xl">
        <ul aria-label="Números seleccionados" className="flex max-h-20 flex-wrap gap-1.5 overflow-y-auto">
          {visible.map((n) => {
            const label = formatNumber(n, digits)
            return (
              <li key={n} className="flex items-center gap-1 rounded-full border border-neutral-300 bg-neutral-100 py-0.5 pl-2.5 pr-1 text-xs font-bold tabular-nums text-neutral-900">
                {label}
                <button
                  type="button"
                  aria-label={`Quitar ${label}`}
                  onClick={() => onRemove(n)}
                  className="flex h-5 w-5 items-center justify-center rounded-full bg-neutral-200 text-[10px] leading-none"
                >
                  ✕
                </button>
              </li>
            )
          })}
          {hidden > 0 ? <li className="rounded-full bg-neutral-200 px-2.5 py-0.5 text-xs font-bold">+{hidden}</li> : null}
        </ul>
        {extras.length > 0 ? (
          <details className="text-xs text-neutral-600">
            <summary className="cursor-pointer font-semibold uppercase">Oportunidades</summary>
            <ul className="mt-1 flex max-h-24 flex-col gap-0.5 overflow-y-auto">
              {extras.map((n) => (
                <li key={n} className="tabular-nums">
                  {formatNumber(n, digits)} → {summary.extras[n].map((x) => formatNumber(x, digits)).join(', ')}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        <div className="flex items-center gap-3">
          <p className="flex-1 text-sm font-bold uppercase" aria-live="polite">
            {priceLine(summary.count, summary.total, isFree)}
          </p>
          <button
            type="button"
            onClick={() => onReserve(selection)}
            className="rounded-xl border-2 border-brand bg-brand px-5 py-2 text-base font-bold uppercase text-brand-contrast"
          >
            APARTAR
          </button>
        </div>
      </div>
    </section>
  )
}
