'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PricePackage } from '@/lib/domain/pricing'
import type { OpportunityType } from '@/lib/domain/opportunities'
import { isTaken } from '@/lib/domain/bitmap'
import { SIGNS } from '@/lib/domain/signs'
import { addMany, maxSelectable, summary, toggle, type Selection } from '@/lib/domain/selection'
import { useTakenBitmap } from './useTakenBitmap'
import { NumberSearch } from './NumberSearch'
import { LuckyMachine } from './LuckyMachine'
import { TicketGrid } from './TicketGrid'
import { SelectionBar } from './SelectionBar'
import { ReserveModal } from './ReserveModal'
import type { PayInfo } from './PayAndUpload'

/** Solo los datos (serializables) de la rifa que necesita la parte interactiva. */
export type PickerRaffle = {
  id: string
  code: string
  total_tickets: number
  digits: number
  start_from: number
  is_sign: boolean
  is_free: boolean
  show_taken: boolean
  max_per_reservation: number
  opportunity_type: OpportunityType
  opportunity_offsets: number[]
}

type Props = {
  raffle: PickerRaffle
  packages: PricePackage[]
  showOpportunitiesInMachine: boolean
  /** settings.show_folio: el folio solo se muestra en el resultado si el cliente lo habilita. */
  showFolio: boolean
  /** Cuentas, aviso y plazo para el paso "pagar" tras apartar. */
  pay: PayInfo
  source: 't' | 'f' | 'n' | 'v' | null
  /** Estados del select del apartado (los del cliente o, si no tiene, todos). */
  allowedStates: readonly string[]
}

const GONE = 'Algunos números ya no están disponibles'

/** Isla cliente de la lista: signo, buscador, maquinita, cuadrícula y barra de selección. */
export function TicketPicker({ raffle, packages, showOpportunitiesInMachine, showFolio, pay, source, allowedStates }: Props) {
  const [sign, setSign] = useState(raffle.is_sign ? 1 : 0)
  const [selection, setSelection] = useState<Selection>([])
  const [notice, setNotice] = useState<string | null>(null)
  const [reserveOpen, setReserveOpen] = useState(false)
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  // Última selección renderizada, para decidir avisos fuera de los updaters (que deben ser puros).
  const selRef = useRef(selection)
  useEffect(() => {
    selRef.current = selection
  }, [selection])
  useEffect(() => () => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current)
  }, [])
  const max = maxSelectable(raffle)
  const { start_from: startFrom } = raffle

  const flash = useCallback((msg: string) => {
    setNotice(msg)
    if (noticeTimer.current) clearTimeout(noticeTimer.current)
    noticeTimer.current = setTimeout(() => setNotice(null), 5_000)
  }, [])

  // Números que se ocuparon mientras estaban seleccionados: se quitan y se avisa.
  const onBits = useCallback(
    (bits: Uint8Array) => {
      if (!selRef.current.some((n) => isTaken(bits, n, startFrom))) return
      setSelection((sel) => sel.filter((n) => !isTaken(bits, n, startFrom)))
      flash(GONE)
    },
    [flash, startFrom],
  )
  const { bits, stale, retrying, refresh } = useTakenBitmap(raffle.id, sign, onBits)

  const onToggle = useCallback(
    (n: number) => {
      const cur = selRef.current
      if (!cur.includes(n) && max > 1 && cur.length >= max) flash(`Máximo ${max} boletos por apartado`)
      setSelection((sel) => toggle(sel, n, max))
    },
    [flash, max],
  )
  const onNumbers = useCallback((nums: number[]) => setSelection((sel) => addMany(sel, nums, max)), [max])

  // Tras un apartado (con o sin números apartados): limpiar la selección y recargar el mapa.
  const onReserveClose = useCallback(
    (reserved: boolean) => {
      setReserveOpen(false)
      if (!reserved) return
      setSelection([])
      refresh()
    },
    [refresh],
  )

  // Con la barra de selección o el modal visibles se oculta el botón flotante de WhatsApp.
  const selectionOpen = selection.length > 0 || reserveOpen
  useEffect(() => {
    if (!selectionOpen) return
    document.body.setAttribute('data-selection-open', '')
    return () => document.body.removeAttribute('data-selection-open')
  }, [selectionOpen])

  const selectedSet = useMemo(() => new Set(selection), [selection])
  const sum = useMemo(() => summary(selection, packages, raffle), [selection, packages, raffle])
  const hasOffsets = raffle.opportunity_offsets.length > 0

  return (
    <div className="flex flex-col gap-4" data-source={source ?? undefined}>
      {raffle.is_sign ? (
        <label className="flex flex-col gap-1 text-sm font-semibold uppercase">
          Signo
          <select
            value={sign}
            onChange={(e) => {
              setSign(Number(e.target.value))
              setSelection([])
            }}
            className="rounded-xl border-2 border-neutral-300 bg-white px-3 py-2 text-base normal-case"
          >
            {SIGNS.map((name, i) => (
              <option key={name} value={i + 1}>
                {name}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      <NumberSearch key={`search-${sign}`} inputRef={searchRef} raffleId={raffle.id} sign={sign} digits={raffle.digits} selected={selectedSet} onToggle={onToggle} />

      <LuckyMachine
        key={`machine-${sign}`}
        raffleId={raffle.id}
        sign={sign}
        digits={raffle.digits}
        remaining={max - selection.length}
        selected={selectedSet}
        showOpportunities={showOpportunitiesInMachine}
        opportunityType={raffle.opportunity_type}
        offsets={raffle.opportunity_offsets}
        onNumbers={onNumbers}
      />

      <p className="flex items-center justify-center gap-2 text-sm font-semibold uppercase">
        <span aria-hidden className="h-4 w-4 rounded border border-neutral-400 bg-white" />
        Blancos - Disponibles
      </p>

      {notice ? (
        <p role="status" className="rounded-xl bg-amber-100 px-3 py-2 text-center text-sm font-semibold text-amber-900">
          {notice}
        </p>
      ) : null}

      <TicketGrid
        total={raffle.total_tickets}
        startFrom={startFrom}
        digits={raffle.digits}
        showTaken={raffle.show_taken}
        bits={bits}
        selected={selectedSet}
        stale={stale}
        retrying={retrying}
        onRefresh={refresh}
        onToggle={onToggle}
      />

      {/* Espacio para que la barra fija no tape el final de la lista. */}
      {selection.length > 0 ? <div aria-hidden className="h-48" /> : null}

      <SelectionBar
        selection={selection}
        summary={sum}
        digits={raffle.digits}
        isFree={raffle.is_free}
        showOpportunities={hasOffsets}
        onRemove={(n) => setSelection((sel) => sel.filter((x) => x !== n))}
        onReserve={() => setReserveOpen(true)}
      />

      {reserveOpen ? (
        <ReserveModal
          raffle={raffle}
          selection={selection}
          sign={sign}
          allowedStates={allowedStates}
          source={source}
          showFolio={showFolio}
          pay={pay}
          fallbackFocus={searchRef}
          onClose={onReserveClose}
        />
      ) : null}
    </div>
  )
}
