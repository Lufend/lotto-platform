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

/**
 * Barra fija sobre la TrustBar: chips con ✕, oportunidades, precio y botón APARTAR. Todo lo que se toca mide
 * al menos 44 × 44 px (el círculo del ✕ es más chico, pero el botón ocupa todo el alto del chip).
 */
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
        <ul aria-label="Números seleccionados" className="flex max-h-[6.25rem] flex-wrap gap-1.5 overflow-y-auto">
          {visible.map((n) => {
            const label = formatNumber(n, digits)
            return (
              <li key={n} className="flex min-h-11 items-center rounded-full border border-neutral-300 bg-neutral-100 pl-3 text-xs font-bold tabular-nums text-neutral-900">
                {label}
                <button
                  type="button"
                  aria-label={`Quitar ${label}`}
                  onClick={() => onRemove(n)}
                  className="flex size-11 items-center justify-center rounded-full"
                >
                  <span aria-hidden className="flex size-6 items-center justify-center rounded-full bg-neutral-200 text-[10px] leading-none">
                    ✕
                  </span>
                </button>
              </li>
            )
          })}
          {hidden > 0 ? <li className="flex min-h-11 items-center rounded-full bg-neutral-200 px-3 text-xs font-bold">+{hidden}</li> : null}
        </ul>
        {extras.length > 0 ? (
          <details className="text-xs text-neutral-600">
            <summary className="min-h-11 cursor-pointer py-3.5 leading-4 font-semibold uppercase">Oportunidades</summary>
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
            className="min-h-11 min-w-11 rounded-xl border-2 border-brand bg-brand px-5 py-2 text-base font-bold uppercase text-brand-contrast"
          >
            APARTAR
          </button>
        </div>
      </div>
    </section>
  )
}
