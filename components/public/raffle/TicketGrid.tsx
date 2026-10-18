'use client'

import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { availableInto, isTaken } from '@/lib/domain/bitmap'
import { formatNumber } from '@/lib/domain/opportunities'

const ROW_HEIGHT = 44
/**
 * Boletos por bloque. La altura virtual de la cuadrícula es filas × 44 px: con un millón de boletos en una
 * pantalla angosta (3 columnas) serían ~14.7 M px, cerca del alto máximo de un elemento en Firefox (~17.9 M px).
 * Por bloques de 100 000 queda en ≤ 1.5 M px y el selector de bloque solo aparece en rifas más grandes.
 */
export const GRID_BLOCK = 100_000

type Props = {
  total: number
  startFrom: number
  digits: number
  showTaken: boolean
  bits: Uint8Array | null
  selected: ReadonlySet<number>
  stale: boolean
  /** La API respondió 429 y se reintenta con espera (useTakenBitmap): aviso discreto en vez de quedarse vieja. */
  retrying?: boolean
  onRefresh: () => void
  onToggle: (n: number) => void
}

/**
 * Cuadrícula de boletos virtualizada por filas (@tanstack/react-virtual) dentro de un contenedor
 * de ~60vh. Ocupa todo el ancho de la ventana (sale del contenedor de 520 px: márgenes de 16 px,
 * máx. 1400 px centrado). Columnas = floor(ancho / (digits*10+20)), sin tope. Libre blanco, ocupado
 * gris oscuro (deshabilitado), seleccionado color de marca. Rifas de más de 100 000 boletos (o libres, si se
 * ocultan los ocupados) se muestran por bloques de 100 000 con un selector sobre la cuadrícula.
 */
export function TicketGrid({ total, startFrom, digits, showTaken, bits, selected, stale, retrying = false, onRefresh, onToggle }: Props) {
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
  // Con ocupados ocultos solo se virtualizan los libres. El buffer (4 B por boleto) se reserva una vez por
  // tamaño de rifa y se reescribe en cada mapa nuevo (cada 30 s o por Realtime), en vez de 4 MB nuevos por
  // refresco en una rifa de un millón. Ojo: la vista `available` comparte el buffer; un render descartado (render
  // concurrente) lo reescribiría bajo la vista confirmada hasta el siguiente commit. Aquí no hay transiciones.
  const buffer = useMemo(() => (showTaken ? null : new Int32Array(total)), [showTaken, total])
  const available = useMemo(
    () => (bits && buffer ? availableInto(bits, total, startFrom, buffer) : null),
    [bits, buffer, total, startFrom],
  )
  const count = available ? available.length : total
  const at = (idx: number) => (available ? available[idx] : startFrom + idx)

  // Bloque actual (índices [blockStart, blockStart + blockLen) de la lista); se acota si la lista se achica.
  const blocks = Math.max(1, Math.ceil(count / GRID_BLOCK))
  const [blockState, setBlock] = useState(0)
  const block = Math.min(blockState, blocks - 1)
  const blockStart = block * GRID_BLOCK
  const blockLen = Math.max(0, Math.min(GRID_BLOCK, count - blockStart))
  const rows = bits ? Math.ceil(blockLen / cols) : 0
  const goToBlock = (b: number) => {
    setBlock(b)
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }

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
      {retrying ? (
        <p role="status" data-testid="ticket-grid-retrying" className="text-center text-xs text-neutral-600">
          Actualizando… reintentando en unos segundos
        </p>
      ) : null}
      {bits && blocks > 1 ? (
        <div className="flex items-center gap-2" data-testid="ticket-grid-blocks">
          <button
            type="button"
            onClick={() => goToBlock(block - 1)}
            disabled={block === 0}
            aria-label="Bloque anterior"
            className="min-h-11 min-w-11 rounded-xl border-2 border-neutral-300 bg-white px-3 text-lg font-semibold disabled:opacity-40"
          >
            ‹
          </button>
          <select
            aria-label="Bloque de boletos"
            value={block}
            onChange={(e) => goToBlock(Number(e.target.value))}
            className="min-h-11 flex-1 rounded-xl border-2 border-neutral-300 bg-white px-3 text-base tabular-nums"
          >
            {Array.from({ length: blocks }, (_, b) => {
              const first = b * GRID_BLOCK
              const last = Math.min(first + GRID_BLOCK, count) - 1
              return (
                <option key={b} value={b}>
                  {formatNumber(at(first), digits)} – {formatNumber(at(last), digits)}
                </option>
              )
            })}
          </select>
          <button
            type="button"
            onClick={() => goToBlock(block + 1)}
            disabled={block === blocks - 1}
            aria-label="Bloque siguiente"
            className="min-h-11 min-w-11 rounded-xl border-2 border-neutral-300 bg-white px-3 text-lg font-semibold disabled:opacity-40"
          >
            ›
          </button>
        </div>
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
                if (idx >= blockLen) break
                cells.push(at(blockStart + idx))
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
