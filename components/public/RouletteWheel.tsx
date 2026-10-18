'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { RouletteWheel as Wheel } from '@/components/shared/RouletteWheel'
import { targetRotation } from '@/lib/domain/roulette-wheel'
import { drawKey, newestUnseen, parseDraws, type PublicDraw } from '@/lib/domain/roulette'
import { formatNumber } from '@/lib/domain/opportunities'
import { signName } from '@/lib/domain/signs'
import { backoffDelay } from '@/lib/domain/backoff'

export const POLL_MS = 5000
/** Tras un 429 (límite por IP y rifa): reintento exponencial con jitter, 5–10 s, 10–20 s, … hasta 30–60 s. */
const BACKOFF_BASE_MS = 2 * POLL_MS
const BACKOFF_MAX_MS = 60_000

const REDUCED = '(prefers-reduced-motion: reduce)'
function subscribeReduced(cb: () => void) {
  const mq = window.matchMedia(REDUCED)
  mq.addEventListener('change', cb)
  return () => mq.removeEventListener('change', cb)
}
const useReducedMotion = () =>
  useSyncExternalStore(subscribeReduced, () => window.matchMedia(REDUCED).matches, () => false)

const TIME = new Intl.DateTimeFormat('es-MX', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Mexico_City' })

function numberLabel(d: PublicDraw, digits: number) {
  const s = signName(d.sign)
  return s ? `${formatNumber(d.number, digits)} · ${s}` : formatNumber(d.number, digits)
}

function timeLabel(iso: string) {
  const t = new Date(iso)
  return Number.isNaN(t.getTime()) ? '' : TIME.format(t)
}

/**
 * Ruleta pública de solo lectura: el público **no** puede girar. Consulta los giros cada 5 s; cuando
 * llega uno nuevo, la rueda gira hasta el último dígito del número (ya decidido en el servidor) y
 * luego lo muestra. Con `prefers-reduced-motion` no hay animación. Ante un 429 espera más entre consultas
 * (exponencial con jitter) y muestra "Actualizando… reintentando" hasta la siguiente respuesta buena.
 */
export function PublicRoulette({ raffleId, digits, initialDraws }: { raffleId: string; digits: number; initialDraws: PublicDraw[] }) {
  const reducedMotion = useReducedMotion()
  const [draws, setDraws] = useState(initialDraws)
  const [shown, setShown] = useState<PublicDraw | null>(initialDraws[0] ?? null)
  const [rotation, setRotation] = useState(() => (initialDraws[0] ? targetRotation(0, initialDraws[0].number % 10, 0) : 0))
  const [spinning, setSpinning] = useState(false)
  const seen = useRef<string | null>(initialDraws[0] ? drawKey(initialDraws[0]) : '')
  const busy = useRef(false)
  const pending = useRef<{ draw: PublicDraw; list: PublicDraw[] } | null>(null)
  const [retrying, setRetrying] = useState(false)

  useEffect(() => {
    let stop = false
    let timer: number | undefined
    let attempt = 0
    /** `'limited'` = 429; `'ok'` = respuesta buena; `'skip'` = no se consultó o falló otra cosa. */
    async function poll(): Promise<'limited' | 'ok' | 'skip'> {
      if (busy.current || document.hidden) return 'skip'
      try {
        const res = await fetch(`/api/raffles/${raffleId}/roulette`, { cache: 'no-store' })
        if (stop) return 'skip'
        if (res.status === 429) return 'limited'
        if (!res.ok) return 'skip'
        const list = parseDraws(((await res.json()) as { draws?: unknown }).draws)
        if (stop || busy.current) return 'ok'
        const next = newestUnseen(list, seen.current)
        if (!next) {
          setDraws(list)
          // Se borró el último giro: se muestra el que ahora es el más reciente, sin animarlo.
          const latest = list[0] ?? null
          if (seen.current && (!latest || drawKey(latest) !== seen.current)) {
            seen.current = latest ? drawKey(latest) : ''
            setShown(latest)
          }
          return 'ok'
        }
        // La lista se actualiza al detenerse la rueda, para no adelantar el resultado.
        seen.current = drawKey(next)
        busy.current = true
        pending.current = { draw: next, list }
        setShown(null)
        setRotation((r) => targetRotation(r, next.number % 10))
        setSpinning(true)
        return 'ok'
      } catch {
        // Sin red: se reintenta en el siguiente ciclo.
        return 'skip'
      }
    }
    // Cadena de timeouts (no setInterval) para poder alargar la espera tras un 429.
    async function tick() {
      const r = await poll()
      if (stop) return
      if (r === 'limited') {
        setRetrying(true)
        timer = window.setTimeout(tick, backoffDelay(attempt++, BACKOFF_BASE_MS, BACKOFF_MAX_MS))
        return
      }
      if (r === 'ok') {
        attempt = 0
        setRetrying(false)
      }
      timer = window.setTimeout(tick, POLL_MS)
    }
    timer = window.setTimeout(tick, POLL_MS)
    return () => {
      stop = true
      window.clearTimeout(timer)
    }
  }, [raffleId])

  const settled = useCallback(() => {
    const p = pending.current
    pending.current = null
    busy.current = false
    setSpinning(false)
    if (p) {
      setShown(p.draw)
      setDraws(p.list)
    }
  }, [])

  return (
    <div className="flex flex-col gap-5">
      <Wheel
        rotation={rotation}
        spinning={spinning}
        reducedMotion={reducedMotion}
        onSettled={settled}
        center={shown ? formatNumber(shown.number, digits) : ''}
      />
      {retrying ? (
        <p role="status" data-testid="roulette-retrying" className="-mt-3 text-center text-xs text-neutral-600">
          Actualizando… reintentando en unos segundos
        </p>
      ) : null}
      <section aria-label="Último giro" aria-live="polite" className="rounded-2xl border-2 border-brand bg-white p-4 text-center shadow-sm">
        <h2 className="text-sm font-bold uppercase text-neutral-700">Último giro</h2>
        {spinning ? (
          <p className="text-lg font-bold uppercase text-brand-text">Girando…</p>
        ) : shown ? (
          <>
            <p className="text-3xl font-extrabold tabular-nums text-brand-text">{numberLabel(shown, digits)}</p>
            {shown.holder_masked ? <p className="text-sm font-semibold uppercase text-neutral-800">{shown.holder_masked}</p> : null}
          </>
        ) : (
          <p className="text-sm text-neutral-600">Todavía no hay giros. Esta página se actualiza sola.</p>
        )}
      </section>
      {draws.length > 1 ? (
        <section aria-labelledby="draws-title" className="flex flex-col gap-2">
          <h2 id="draws-title" className="text-center text-sm font-bold uppercase text-neutral-700">
            Giros anteriores
          </h2>
          <ol className="divide-y divide-neutral-200 rounded-xl border border-neutral-200 bg-white">
            {draws.slice(1).map((d) => (
              <li key={drawKey(d)} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span className="font-bold tabular-nums text-neutral-900">{numberLabel(d, digits)}</span>
                <span className="truncate uppercase text-neutral-700">{d.holder_masked}</span>
                <span className="shrink-0 tabular-nums text-neutral-500">{timeLabel(d.created_at)}</span>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </div>
  )
}
