'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { bitmapFromBase64 } from '@/lib/domain/bitmap'
import { backoffDelay } from '@/lib/domain/backoff'
import { createBrowserSupabase } from '@/lib/supabase/browser'
import { watchRaffleChannel } from '@/lib/realtime/raffle-channel'

const DEBOUNCE_MS = 1_000
const POLL_MS = 30_000
const STALE_MS = 10_000
/** Tras un 429: reintento exponencial con jitter (2.5–5 s, 5–10 s, … hasta 30–60 s). */
const BACKOFF_BASE_MS = 5_000
const BACKOFF_MAX_MS = 60_000

type Loaded = { key: string; bits: Uint8Array }

/**
 * `'limited'` si la API respondió 429 (límite por IP y rifa); `null` si falla la red, otra respuesta o se
 * canceló (el siguiente sondeo reintenta).
 */
async function fetchBitmap(raffleId: string, sign: number, signal: AbortSignal): Promise<Uint8Array | 'limited' | null> {
  try {
    const res = await fetch(`/api/raffles/${raffleId}/bitmap?sign=${sign}`, { cache: 'no-store', signal })
    if (res.status === 429) return 'limited'
    if (!res.ok) return null
    const body = (await res.json()) as { bitmap?: unknown }
    return typeof body.bitmap === 'string' ? bitmapFromBase64(body.bitmap) : null
  } catch {
    return null
  }
}

/**
 * Mapa de bits de boletos ocupados de una rifa/signo. Carga inicial, recarga con debounce de 1 s
 * ante `tickets_changed` (Realtime; el payload no dice si se tomó o liberó), sondeo cada 30 s y al
 * volver a la pestaña. `stale` = el canal Realtime lleva > 10 s sin estar SUBSCRIBED.
 * `onChange` recibe cada mapa nuevo (para quitar de la selección los que se ocuparon).
 * Ante un 429 no se queda callado: `retrying` = true (la UI muestra "Actualizando… reintentando") y se
 * reintenta con espera exponencial y jitter; mientras tanto se omiten sondeo, Realtime y recargas manuales
 * (solo sumarían más 429 a la misma IP). El primer mapa que llega reinicia la espera y apaga `retrying`.
 */
export function useTakenBitmap(
  raffleId: string,
  sign: number,
  onChange?: (bits: Uint8Array) => void,
): { bits: Uint8Array | null; stale: boolean; retrying: boolean; refresh: () => void } {
  const key = `${raffleId}:${sign}`
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [stale, setStale] = useState(false)
  // Rifa/signo en espera tras un 429 (null = ninguno): por llave, para no arrastrarlo al cambiar de signo.
  const [retryingKey, setRetryingKey] = useState<string | null>(null)
  const onChangeRef = useRef(onChange)
  const seq = useRef(0)
  const ctrl = useRef<AbortController | null>(null)
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const attempt = useRef(0)

  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  const clearRetry = useCallback(() => {
    if (retryTimer.current) clearTimeout(retryTimer.current)
    retryTimer.current = null
    attempt.current = 0
  }, [])

  const load = useCallback((raffle: string, s: number) => {
    const k = `${raffle}:${s}`
    const run = (fromRetry: boolean) => {
      // En espera tras un 429: solo el reintento programado consulta.
      if (retryTimer.current && !fromRetry) return
      const id = ++seq.current
      ctrl.current?.abort()
      const ac = new AbortController()
      ctrl.current = ac
      void fetchBitmap(raffle, s, ac.signal).then((bits) => {
        if (!bits || id !== seq.current) return
        if (bits === 'limited') {
          setRetryingKey(k)
          const delay = backoffDelay(attempt.current++, BACKOFF_BASE_MS, BACKOFF_MAX_MS)
          retryTimer.current = setTimeout(() => {
            retryTimer.current = null
            run(true)
          }, delay)
          return
        }
        attempt.current = 0
        setRetryingKey(null)
        setLoaded({ key: k, bits })
        onChangeRef.current?.(bits)
      })
    }
    run(false)
  }, [])

  const refresh = useCallback(() => {
    load(raffleId, sign)
  }, [load, raffleId, sign])

  // Carga inicial, sondeo y recarga al volver a la pestaña: por rifa y signo.
  useEffect(() => {
    load(raffleId, sign)
    const poll = setInterval(() => load(raffleId, sign), POLL_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible') load(raffleId, sign)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      ctrl.current?.abort()
      clearRetry()
      clearInterval(poll)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [load, clearRetry, raffleId, sign])

  // Canal Realtime: solo por rifa (el topic no incluye el signo), recarga el signo actual vía ref.
  const refreshRef = useRef(refresh)
  useEffect(() => {
    refreshRef.current = refresh
  }, [refresh])
  useEffect(
    () =>
      watchRaffleChannel(createBrowserSupabase(), raffleId, {
        onChange: () => refreshRef.current(),
        onStale: setStale,
        debounceMs: DEBOUNCE_MS,
        staleMs: STALE_MS,
      }),
    [raffleId],
  )

  return { bits: loaded?.key === key ? loaded.bits : null, stale, retrying: retryingKey === key, refresh }
}
