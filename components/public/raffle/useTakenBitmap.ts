'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { bitmapFromBase64 } from '@/lib/domain/bitmap'
import { createBrowserSupabase } from '@/lib/supabase/browser'

const DEBOUNCE_MS = 1_000
const POLL_MS = 30_000
const STALE_MS = 10_000

type Loaded = { key: string; bits: Uint8Array }

/** `null` si falla la red, la respuesta o se canceló (el siguiente sondeo reintenta). */
async function fetchBitmap(raffleId: string, sign: number, signal: AbortSignal): Promise<Uint8Array | null> {
  try {
    const res = await fetch(`/api/raffles/${raffleId}/bitmap?sign=${sign}`, { cache: 'no-store', signal })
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
 */
export function useTakenBitmap(
  raffleId: string,
  sign: number,
  onChange?: (bits: Uint8Array) => void,
): { bits: Uint8Array | null; stale: boolean; refresh: () => void } {
  const key = `${raffleId}:${sign}`
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [stale, setStale] = useState(false)
  const onChangeRef = useRef(onChange)
  const seq = useRef(0)
  const ctrl = useRef<AbortController | null>(null)

  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  const load = useCallback((raffle: string, s: number) => {
    const id = ++seq.current
    ctrl.current?.abort()
    const ac = new AbortController()
    ctrl.current = ac
    void fetchBitmap(raffle, s, ac.signal).then((bits) => {
      if (!bits || id !== seq.current) return
      setLoaded({ key: `${raffle}:${s}`, bits })
      onChangeRef.current?.(bits)
    })
  }, [])

  const refresh = useCallback(() => {
    load(raffleId, sign)
  }, [load, raffleId, sign])

  useEffect(() => {
    load(raffleId, sign)

    let debounce: ReturnType<typeof setTimeout> | null = null
    let staleTimer: ReturnType<typeof setTimeout> | null = null
    const armStale = () => {
      staleTimer ??= setTimeout(() => setStale(true), STALE_MS)
    }
    const clearStale = () => {
      if (staleTimer) clearTimeout(staleTimer)
      staleTimer = null
      setStale(false)
    }
    armStale()

    const poll = setInterval(() => load(raffleId, sign), POLL_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible') load(raffleId, sign)
    }
    document.addEventListener('visibilitychange', onVisible)

    const supabase = createBrowserSupabase()
    const channel = supabase
      .channel(`raffle:${raffleId}`)
      .on('broadcast', { event: 'tickets_changed' }, () => {
        if (debounce) clearTimeout(debounce)
        debounce = setTimeout(() => load(raffleId, sign), DEBOUNCE_MS)
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') clearStale()
        else armStale()
      })

    return () => {
      ctrl.current?.abort()
      if (debounce) clearTimeout(debounce)
      if (staleTimer) clearTimeout(staleTimer)
      clearInterval(poll)
      document.removeEventListener('visibilitychange', onVisible)
      void supabase.removeChannel(channel)
    }
  }, [load, raffleId, sign])

  return { bits: loaded?.key === key ? loaded.bits : null, stale, refresh }
}
