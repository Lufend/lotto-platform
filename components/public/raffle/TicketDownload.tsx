'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { MESSAGES } from '@/lib/domain/messages'
import { formatNumber } from '@/lib/domain/opportunities'
import { TicketCard, type TicketFlags, type TicketItem, type TicketRaffle } from './TicketCard'

type State =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'free' }
  | { kind: 'found'; items: TicketItem[] }

type Props = { raffle: TicketRaffle; flags: TicketFlags; number: number }

/** Boleto digital: consulta el número y permite descargarlo como PNG. */
export function TicketDownload({ raffle, flags, number }: Props) {
  const inRange = number >= raffle.start_from && number < raffle.start_from + raffle.total_tickets
  const [state, setState] = useState<State>({ kind: 'loading' })
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    if (!inRange) return
    const ctrl = new AbortController()
    fetch('/api/tickets', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ raffleId: raffle.id, q: String(number) }),
      cache: 'no-store',
      signal: ctrl.signal,
    })
      .then(async (res) => {
        const body = (await res.json().catch(() => ({}))) as { items?: TicketItem[]; message?: unknown }
        if (!res.ok) {
          setState({ kind: 'error', message: typeof body.message === 'string' ? body.message : MESSAGES.internal })
          return
        }
        const items = (body.items ?? []).filter((t) => t.number === number)
        setState(items.length ? { kind: 'found', items } : { kind: 'free' })
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setState({ kind: 'error', message: 'Sin conexión, intenta de nuevo.' })
      })
    return () => ctrl.abort()
  }, [inRange, raffle.id, number, retry])

  if (!inRange) {
    return <p className="rounded-xl bg-amber-100 px-3 py-2 text-center text-sm font-semibold text-amber-900">Ese número no existe en esta rifa.</p>
  }
  if (state.kind === 'loading') {
    return (
      <p role="status" className="text-center text-sm">
        Cargando boleto…
      </p>
    )
  }
  if (state.kind === 'error') {
    return (
      <div className="flex flex-col gap-3">
        <p role="alert" className="rounded-xl bg-red-100 px-3 py-2 text-center text-sm font-semibold text-red-900">
          {state.message}
        </p>
        <button
          type="button"
          onClick={() => {
            setState({ kind: 'loading' })
            setRetry((r) => r + 1)
          }}
          className="rounded-xl border-2 border-brand px-4 py-3 text-base font-bold uppercase text-brand-text"
        >
          REINTENTAR
        </button>
      </div>
    )
  }
  if (state.kind === 'free') {
    return (
      <div className="flex flex-col items-center gap-3 text-center">
        <p className="text-4xl font-bold tabular-nums">{formatNumber(number, raffle.digits)}</p>
        <p className="text-lg font-bold uppercase">Este boleto está disponible</p>
        <Link
          href={`/${raffle.code}-lista`}
          className="rounded-xl border-2 border-brand bg-brand px-4 py-3 text-base font-bold uppercase text-brand-contrast"
        >
          APARTAR BOLETOS
        </Link>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-6">
      {state.items.map((item) => (
        <DownloadableTicket key={item.sign} raffle={raffle} flags={flags} item={item} />
      ))}
    </div>
  )
}

function DownloadableTicket({ raffle, flags, item }: { raffle: TicketRaffle; flags: TicketFlags; item: TicketItem }) {
  const node = useRef<HTMLElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function download() {
    if (!node.current || busy) return
    setBusy(true)
    setError(null)
    try {
      const { toPng } = await import('html-to-image')
      const url = await toPng(node.current, { pixelRatio: 2, backgroundColor: '#ffffff', cacheBust: true })
      const a = document.createElement('a')
      a.href = url
      a.download = `boleto-${raffle.code}-${formatNumber(item.number, raffle.digits)}.png`
      document.body.appendChild(a)
      a.click()
      a.remove()
    } catch {
      setError('No pudimos generar la imagen, intenta de nuevo.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <TicketCard ref={node} raffle={raffle} flags={flags} item={item} large />
      {error ? (
        <p role="alert" className="rounded-xl bg-red-100 px-3 py-2 text-center text-sm font-semibold text-red-900">
          {error}
        </p>
      ) : null}
      <button
        type="button"
        onClick={() => void download()}
        disabled={busy}
        className="flex items-center justify-center gap-2 rounded-xl border-2 border-brand bg-brand px-4 py-3 text-base font-bold uppercase text-brand-contrast disabled:opacity-60"
      >
        {busy ? <span aria-hidden className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : null}
        DESCARGAR BOLETO
      </button>
    </div>
  )
}
