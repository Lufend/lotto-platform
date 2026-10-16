'use client'

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { MESSAGES } from '@/lib/domain/messages'
import { normalizePhone } from '@/lib/domain/phone'
import { latestProofNotice, type ProofSummary } from '@/lib/domain/reserve-ui'
import { ProofUploader } from './ProofUploader'
import { TicketCard, type TicketFlags, type TicketItem, type TicketRaffle } from './TicketCard'

type Query = { kind: 'phone' | 'number'; q: string }
type Page = { items: TicketItem[]; next_cursor: number | null; proofs: ProofSummary[] }
type Fetched = { ok: true; page: Page } | { ok: false; message: string }

/** Teléfono (10 dígitos, acepta +52) → búsqueda por teléfono; solo dígitos → número; otro → inválido. */
function classify(raw: string): Query | null {
  const input = raw.trim()
  if (!input) return null
  const phone = normalizePhone(input)
  if (phone) return { kind: 'phone', q: phone }
  if (/^\d+$/.test(input)) return { kind: 'number', q: input }
  return null
}

async function fetchTickets(raffleId: string, q: string, cursor: number | null): Promise<Fetched> {
  try {
    // POST: q puede ser un teléfono y no debe quedar en la URL.
    const res = await fetch('/api/tickets', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ raffleId, q, cursor }),
      cache: 'no-store',
    })
    const body = (await res.json().catch(() => ({}))) as Partial<Page> & { message?: unknown }
    if (!res.ok) return { ok: false, message: typeof body.message === 'string' ? body.message : MESSAGES.internal }
    return { ok: true, page: { items: body.items ?? [], next_cursor: body.next_cursor ?? null, proofs: body.proofs ?? [] } }
  } catch {
    return { ok: false, message: 'Sin conexión, intenta de nuevo.' }
  }
}

type Props = { raffle: TicketRaffle; flags: TicketFlags; initialQuery: string }

/**
 * Verificador: busca boletos por teléfono o número, pagina con "VER MÁS" y permite subir comprobante.
 * Por teléfono muestra el estado del comprobante más reciente (rechazado con motivo, o en revisión).
 */
export function VerifierSearch({ raffle, flags, initialQuery }: Props) {
  const [input, setInput] = useState(initialQuery)
  const [query, setQuery] = useState<Query | null>(null)
  const [items, setItems] = useState<TicketItem[] | null>(null)
  const [cursor, setCursor] = useState<number | null>(null)
  const [proofs, setProofs] = useState<ProofSummary[]>([])
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  // Solo la búsqueda más reciente puede escribir resultados.
  const seq = useRef(0)
  // Búsqueda vigente (para que una subida terminada no relance una búsqueda distinta).
  const currentQuery = useRef<Query | null>(null)
  useEffect(() => {
    currentQuery.current = query
  }, [query])

  const run = useCallback(
    async (q: Query) => {
      const id = ++seq.current
      setLoading(true)
      setError(null)
      const r = await fetchTickets(raffle.id, q.q, null)
      if (id !== seq.current) return
      setLoading(false)
      setQuery(q)
      if (r.ok) {
        setItems(r.page.items)
        setCursor(r.page.next_cursor)
        setProofs(q.kind === 'phone' ? r.page.proofs : [])
      } else {
        setItems(null)
        setCursor(null)
        setProofs([])
        setError(r.message)
      }
    },
    [raffle.id],
  )

  const submit = useCallback(
    (raw: string) => {
      setNotice(null)
      const q = classify(raw)
      if (!q) {
        seq.current++
        setLoading(false)
        setItems(null)
        setQuery(null)
        setProofs([])
        setError(MESSAGES.invalid_input)
        return
      }
      void run(q)
    },
    [run],
  )

  // `?q=` en la URL: prellenar y buscar al cargar.
  const auto = useRef(initialQuery)
  useEffect(() => {
    if (auto.current) {
      const q = auto.current
      auto.current = ''
      queueMicrotask(() => submit(q))
    }
  }, [submit])

  async function loadMore() {
    if (!query || cursor === null || loadingMore) return
    const id = seq.current
    setLoadingMore(true)
    const r = await fetchTickets(raffle.id, query.q, cursor)
    setLoadingMore(false)
    if (id !== seq.current) return
    if (r.ok) {
      setItems((prev) => [...(prev ?? []), ...r.page.items])
      setCursor(r.page.next_cursor)
    } else {
      setError(r.message)
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    submit(input)
  }

  const hasReserved = !!items?.some((t) => t.status === 'reserved')
  const latest = query?.kind === 'phone' && !loading ? latestProofNotice(proofs) : null
  // El aviso de rechazo solo tiene sentido si quedan boletos apartados a los que subir un comprobante nuevo.
  const proofNotice = latest?.kind === 'rejected' && !hasReserved ? null : latest
  const showUploader = query?.kind === 'phone' && flags.proofUploadEnabled && hasReserved

  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={onSubmit} className="flex flex-col gap-2">
        <label htmlFor="verifier-q" className="text-sm font-semibold uppercase">
          Teléfono o número de boleto
        </label>
        <div className="flex gap-2">
          <input
            id="verifier-q"
            type="text"
            inputMode="tel"
            autoComplete="tel-national"
            maxLength={40}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            className="min-w-0 flex-1 rounded-xl border-2 border-neutral-300 bg-white px-3 py-2 text-base text-neutral-900"
          />
          <button
            type="submit"
            disabled={loading}
            className="flex items-center gap-2 rounded-xl border-2 border-brand bg-brand px-4 py-2 text-base font-bold uppercase text-brand-contrast disabled:opacity-60"
          >
            {loading ? <span aria-hidden className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : null}
            BUSCAR
          </button>
        </div>
      </form>

      {loading ? (
        <p role="status" className="text-center text-sm">
          Buscando…
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="rounded-xl bg-red-100 px-3 py-2 text-center text-sm font-semibold text-red-900">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="rounded-xl bg-green-100 px-3 py-2 text-center text-sm font-semibold text-green-900">
          {notice}
        </p>
      ) : null}

      {proofNotice?.kind === 'rejected' ? (
        <p role="alert" className="rounded-xl border-2 border-red-300 bg-red-50 px-3 py-2 text-sm font-semibold text-red-900">
          Tu comprobante fue rechazado: {proofNotice.reason}. Sube uno nuevo para confirmar tu participación.
        </p>
      ) : null}
      {proofNotice?.kind === 'pending' ? (
        <p role="status" className="rounded-xl border-2 border-amber-300 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">
          Tu comprobante está en revisión.
        </p>
      ) : null}

      {items && items.length === 0 && !loading ? (
        <p className="text-center text-sm font-semibold">
          No encontramos boletos con ese dato. Si no pagaste a tiempo, tus boletos pudieron liberarse.
        </p>
      ) : null}

      {showUploader && query ? (
        <ProofUploader
          // key: cada búsqueda monta un cargador nuevo (sin archivo ni estado de la anterior).
          key={query.q}
          raffleId={raffle.id}
          phone={query.q}
          onUploaded={() => {
            const started = query
            const now = currentQuery.current
            if (!now || now.kind !== started.kind || now.q !== started.q) return
            setNotice('Comprobante recibido, lo revisaremos pronto.')
            void run(started)
          }}
        />
      ) : null}

      {items && items.length > 0 ? (
        <ul aria-label="Boletos encontrados" className="flex flex-col gap-3">
          {items.map((t) => (
            <li key={`${t.number}-${t.sign}`}>
              <TicketCard raffle={raffle} flags={flags} item={t} showLink />
            </li>
          ))}
        </ul>
      ) : null}

      {cursor !== null && items ? (
        <button
          type="button"
          onClick={() => void loadMore()}
          disabled={loadingMore}
          className="rounded-xl border-2 border-brand px-4 py-3 text-base font-bold uppercase text-brand-text disabled:opacity-60"
        >
          {loadingMore ? 'CARGANDO…' : 'VER MÁS'}
        </button>
      ) : null}
    </div>
  )
}
