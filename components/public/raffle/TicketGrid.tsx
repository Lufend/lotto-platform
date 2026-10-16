'use client'

import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { isTaken } from '@/lib/domain/bitmap'
import { formatNumber } from '@/lib/domain/opportunities'

const ROW_HEIGHT = 44

type Props = {
  total: number
  startFrom: number
  digits: number
  showTaken: boolean
  bits: Uint8Array | null
  selected: ReadonlySet<number>
  stale: boolean
  onRefresh: () => void
  onToggle: (n: number) => void
}

/** Números libres (cuando la rifa oculta los ocupados): solo esos se virtualizan. */
function availableNumbers(bits: Uint8Array, total: number, startFrom: number): Int32Array {
  const out = new Int32Array(total)
  let k = 0
  for (let i = 0; i < total; i++) {
    if ((bits[i >> 3] & (1 << (i & 7))) === 0) out[k++] = startFrom + i
  }
  return out.subarray(0, k)
}

/**
 * Cuadrícula de boletos virtualizada por filas (@tanstack/react-virtual) dentro de un contenedor
 * de ~60vh. Ocupa todo el ancho de la ventana (sale del contenedor de 520 px: márgenes de 16 px,
 * máx. 1400 px centrado). Columnas = floor(ancho / (digits*10+20)), sin tope. Libre blanco, ocupado
 * gris oscuro (deshabilitado), seleccionado color de marca.
 */
export function TicketGrid({ total, startFrom, digits, showTaken, bits, selected, stale, onRefresh, onToggle }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const cols = Math.max(1, Math.floor((width || 320) / (digits * 10 + 20)))
  const available = useMemo(
    () => (bits && !showTaken ? availableNumbers(bits, total, startFrom) : null),
    [bits, showTaken, total, startFrom],
  )
  const count = available ? available.length : total
  const rows = bits ? Math.ceil(count / cols) : 0

  // eslint-disable-next-line react-hooks/incompatible-library -- el virtualizador devuelve funciones no memoizables; este componente no depende del React Compiler
  const virtualizer = useVirtualizer({
    count: rows,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 6,
    initialRect: { width: 320, height: 480 },
  })

  return (
    <div
      data-testid="ticket-grid-wrap"
      className="relative left-1/2 flex w-[calc(100vw-2rem)] max-w-[1400px] -translate-x-1/2 flex-col gap-2"
    >
      {stale ? (
        <button
          type="button"
          onClick={onRefresh}
          className="rounded-xl border-2 border-amber-500 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900"
        >
          Lista desactualizada — toca para recargar
        </button>
      ) : null}
      <div
        ref={scrollRef}
        role="grid"
        aria-label="Boletos"
        aria-busy={bits ? undefined : true}
        aria-rowcount={rows || undefined}
        className="relative h-[60vh] overflow-y-auto overscroll-contain rounded-xl border-2 border-neutral-300 bg-neutral-100 p-1"
      >
        {!bits ? (
          <p className="p-4 text-center text-sm text-neutral-600">Cargando boletos…</p>
        ) : count === 0 ? (
          <p className="p-4 text-center text-sm text-neutral-600">No hay boletos disponibles.</p>
        ) : (
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
            {virtualizer.getVirtualItems().map((row) => {
              const cells: number[] = []
              const first = row.index * cols
              for (let c = 0; c < cols; c++) {
                const idx = first + c
                if (idx >= count) break
                cells.push(available ? available[idx] : startFrom + idx)
              }
              return (
                <div
                  key={row.key}
                  role="row"
                  aria-rowindex={row.index + 1}
                  className="absolute inset-x-0 grid gap-1 px-0.5"
                  style={{ top: row.start, height: ROW_HEIGHT, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
                >
                  {cells.map((n) => (
                    <Cell
                      key={n}
                      n={n}
                      label={formatNumber(n, digits)}
                      taken={isTaken(bits, n, startFrom)}
                      selected={selected.has(n)}
                      onToggle={onToggle}
                    />
                  ))}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

const Cell = memo(function Cell({
  n,
  label,
  taken,
  selected,
  onToggle,
}: {
  n: number
  label: string
  taken: boolean
  selected: boolean
  onToggle: (n: number) => void
}) {
  const cls = taken
    ? 'border-neutral-700 bg-neutral-700 text-neutral-400 line-through'
    : selected
      ? 'border-brand bg-brand text-brand-contrast'
      : 'border-neutral-300 bg-white text-neutral-900 active:bg-brand-soft'
  return (
    <div role="gridcell" className="flex">
      <button
        type="button"
        disabled={taken}
        aria-disabled={taken ? 'true' : undefined}
        aria-pressed={taken ? undefined : selected}
        onClick={() => onToggle(n)}
        className={`my-1 h-9 w-full rounded-lg border text-sm font-semibold tabular-nums ${cls}`}
      >
        {label}
      </button>
    </div>
  )
})
