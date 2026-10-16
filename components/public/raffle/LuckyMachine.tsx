'use client'

import { useEffect, useRef, useState } from 'react'
import { extraNumbers, formatNumber, type OpportunityType } from '@/lib/domain/opportunities'

const PRESETS = [1, 3, 5, 10, 20] as const
const SPIN_MS = 1_200

type Props = {
  raffleId: string
  sign: number
  digits: number
  /** Cuántos más se pueden agregar sin pasar del tope del apartado. */
  remaining: number
  /** Ya seleccionados: se piden de más y se descartan para no repetir. */
  selected: ReadonlySet<number>
  showOpportunities: boolean
  opportunityType: OpportunityType
  offsets: number[]
  /** Recibe los números al terminar la animación (el padre los agrega con `addMany`). */
  onNumbers: (nums: number[]) => void
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
}

function randomDigits(digits: number): string {
  let s = ''
  for (let i = 0; i < digits; i++) s += Math.floor(Math.random() * 10)
  return s
}

/** "Maquinita de la suerte": pide N números libres a `/random`, gira rodillos ~1.2 s y los agrega. */
export function LuckyMachine({ raffleId, sign, digits, remaining, selected, showOpportunities, opportunityType, offsets, onNumbers }: Props) {
  const [open, setOpen] = useState(false)
  const [qty, setQty] = useState(5)
  const [custom, setCustom] = useState('')
  const [reels, setReels] = useState(() => '0'.repeat(digits))
  const [spinning, setSpinning] = useState(false)
  const [drawn, setDrawn] = useState<number[]>([])
  const [error, setError] = useState<string | null>(null)
  const frame = useRef<number | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Giro en curso; se cancela al desmontar (p. ej. cambio de signo con key={sign}) para que una
  // respuesta tardía nunca agregue números de otro signo.
  const spinCtrl = useRef<AbortController | null>(null)

  useEffect(
    () => () => {
      spinCtrl.current?.abort()
      if (frame.current !== null) cancelAnimationFrame(frame.current)
      if (timer.current !== null) clearTimeout(timer.current)
    },
    [],
  )

  function finish(nums: number[], signal: AbortSignal) {
    if (signal.aborted) return
    frame.current = null
    setSpinning(false)
    if (nums.length) setReels(formatNumber(nums[nums.length - 1], digits))
    setDrawn(nums)
    onNumbers(nums)
  }

  async function spin() {
    if (spinning) return
    const want = Math.min(qty, remaining)
    if (want < 1) {
      setError('Ya tienes el máximo de boletos por apartado.')
      return
    }
    spinCtrl.current?.abort()
    const ac = new AbortController()
    spinCtrl.current = ac
    setError(null)
    setDrawn([])
    setSpinning(true)
    const animate = !prefersReducedMotion()
    const start = performance.now()
    if (animate) {
      const tick = () => {
        setReels(randomDigits(digits))
        frame.current = requestAnimationFrame(tick)
      }
      frame.current = requestAnimationFrame(tick)
    }
    let nums: number[] = []
    try {
      const ask = Math.min(1000, want + selected.size)
      const res = await fetch(`/api/raffles/${raffleId}/random?count=${ask}&sign=${sign}`, { cache: 'no-store', signal: ac.signal })
      const body = (await res.json().catch(() => ({}))) as { numbers?: number[]; message?: string }
      if (!res.ok) throw new Error(body.message ?? 'Ocurrió un error, intenta de nuevo.')
      nums = (body.numbers ?? []).filter((n) => !selected.has(n)).slice(0, want)
      if (nums.length === 0) throw new Error('Ya no hay boletos disponibles.')
    } catch (e) {
      if (ac.signal.aborted) return
      if (frame.current !== null) cancelAnimationFrame(frame.current)
      frame.current = null
      setSpinning(false)
      // fetch rechaza con TypeError ante fallas de red (mensaje distinto por navegador).
      setError(e instanceof TypeError || !(e instanceof Error) ? 'Sin conexión, intenta de nuevo.' : e.message)
      return
    }
    if (ac.signal.aborted) return
    const wait = animate ? Math.max(0, SPIN_MS - (performance.now() - start)) : 0
    if (wait === 0) {
      if (frame.current !== null) cancelAnimationFrame(frame.current)
      finish(nums, ac.signal)
      return
    }
    timer.current = setTimeout(() => {
      timer.current = null
      if (frame.current !== null) cancelAnimationFrame(frame.current)
      finish(nums, ac.signal)
    }, wait)
  }

  function choose(n: number) {
    setQty(n)
    setCustom('')
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full rounded-xl border-2 border-brand bg-brand px-4 py-3 text-base font-bold uppercase text-brand-contrast shadow"
      >
        MAQUINITA DE LA SUERTE
      </button>
    )
  }

  return (
    <section aria-label="Maquinita de la suerte" className="flex flex-col gap-3 rounded-xl border-2 border-brand bg-white p-4 text-neutral-900">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold uppercase text-brand-text">MAQUINITA DE LA SUERTE</h2>
        <button type="button" onClick={() => setOpen(false)} aria-label="Cerrar maquinita" className="px-2 text-lg leading-none">
          ✕
        </button>
      </div>
      <div aria-live="polite" aria-label="Rodillos" className="flex justify-center gap-1.5">
        {reels.split('').map((d, i) => (
          <span
            key={i}
            className="flex h-12 w-9 items-center justify-center rounded-lg border-2 border-neutral-300 bg-neutral-50 text-2xl font-bold tabular-nums text-neutral-900"
          >
            {d}
          </span>
        ))}
      </div>
      <p className="text-center text-xs uppercase text-neutral-600">¿Cuántos boletos quieres?</p>
      <div className="flex flex-wrap justify-center gap-2">
        {PRESETS.map((n) => (
          <button
            key={n}
            type="button"
            aria-pressed={qty === n && custom === ''}
            onClick={() => choose(n)}
            className={`h-10 min-w-10 rounded-xl border-2 px-3 text-sm font-bold ${
              qty === n && custom === '' ? 'border-brand bg-brand text-brand-contrast' : 'border-neutral-300 bg-white text-neutral-900'
            }`}
          >
            {n}
          </button>
        ))}
        <input
          type="number"
          inputMode="numeric"
          min={1}
          max={100}
          aria-label="Otra cantidad (1 a 100)"
          placeholder="Otra"
          value={custom}
          onChange={(e) => {
            const v = e.target.value.replace(/\D/g, '').slice(0, 3)
            setCustom(v)
            const n = Number(v)
            if (n >= 1) setQty(Math.min(100, n))
          }}
          className="h-10 w-20 rounded-xl border-2 border-neutral-300 bg-white px-2 text-center text-sm text-neutral-900 placeholder:text-neutral-500"
        />
      </div>
      <button
        type="button"
        onClick={spin}
        disabled={spinning}
        className="rounded-xl border-2 border-brand bg-brand px-4 py-2 text-base font-bold uppercase text-brand-contrast disabled:opacity-60"
      >
        {spinning ? 'GIRANDO…' : 'GIRAR'}
      </button>
      {error ? (
        <p role="alert" className="text-center text-sm text-red-700">
          {error}
        </p>
      ) : null}
      {drawn.length > 0 ? (
        <div className="flex flex-col gap-1 text-center text-sm">
          <p className="font-semibold">¡Agregamos {drawn.length === 1 ? 'tu número' : `${drawn.length} números`} a tu selección!</p>
          {showOpportunities && offsets.length > 0 ? (
            <ul aria-label="Oportunidades de la maquinita" className="flex flex-col gap-0.5 text-xs text-neutral-600">
              {drawn.map((n) => (
                <li key={n}>
                  {formatNumber(n, digits)} →{' '}
                  {extraNumbers(n, offsets, opportunityType, digits)
                    .map((x) => formatNumber(x, digits))
                    .join(', ')}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
