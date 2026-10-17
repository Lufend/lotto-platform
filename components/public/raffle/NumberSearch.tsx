'use client'

import { useState, type FormEvent, type Ref } from 'react'
import { formatNumber } from '@/lib/domain/opportunities'

type Mode = 'exact' | 'contains'

type Props = {
  raffleId: string
  sign: number
  digits: number
  selected: ReadonlySet<number>
  onToggle: (n: number) => void
  /** Campo de búsqueda (TicketPicker devuelve aquí el foco cuando el botón que abrió el apartado ya no existe). */
  inputRef?: Ref<HTMLInputElement>
}

/** Buscador "Exacto" / "Contiene" contra `/api/raffles/[id]/search`; resultados clicables. */
export function NumberSearch({ raffleId, sign, digits, selected, onToggle, inputRef }: Props) {
  const [mode, setMode] = useState<Mode>('exact')
  const [q, setQ] = useState('')
  const [results, setResults] = useState<number[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const query = q.trim()
    if (!/^\d+$/.test(query)) {
      setError('Escribe solo números.')
      setResults(null)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(
        `/api/raffles/${raffleId}/search?mode=${mode}&q=${encodeURIComponent(query)}&sign=${sign}`,
        { cache: 'no-store' },
      )
      const body = (await res.json().catch(() => ({}))) as { numbers?: number[]; message?: string }
      if (!res.ok) {
        setError(body.message ?? 'Ocurrió un error, intenta de nuevo.')
        setResults(null)
      } else {
        setResults(body.numbers ?? [])
      }
    } catch {
      setError('Sin conexión, intenta de nuevo.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-label="Buscador" className="flex flex-col gap-2">
      <form onSubmit={onSubmit} className="flex flex-col gap-2">
        <div role="radiogroup" aria-label="Tipo de búsqueda" className="flex justify-center gap-4 text-sm font-semibold">
          {(
            [
              ['exact', 'Exacto'],
              ['contains', 'Contiene'],
            ] as const
          ).map(([value, label]) => (
            <label key={value} className="flex items-center gap-1.5">
              <input
                type="radio"
                name="search-mode"
                value={value}
                checked={mode === value}
                onChange={() => setMode(value)}
                className="accent-[var(--brand)]"
              />
              {label}
            </label>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            ref={inputRef}
            type="text"
            inputMode="numeric"
            aria-label="Buscar número"
            placeholder="Busca tu número"
            value={q}
            maxLength={Math.max(digits, 1)}
            onChange={(e) => setQ(e.target.value.replace(/\D/g, ''))}
            className="min-w-0 flex-1 rounded-xl border-2 border-neutral-300 px-3 py-2 text-base"
          />
          <button
            type="submit"
            disabled={busy}
            className="rounded-xl border-2 border-brand bg-brand px-4 py-2 text-sm font-bold uppercase text-brand-contrast disabled:opacity-60"
          >
            Buscar
          </button>
        </div>
      </form>
      {error ? (
        <p role="alert" className="text-center text-sm text-red-700">
          {error}
        </p>
      ) : null}
      {results ? (
        results.length === 0 ? (
          <p className="text-center text-sm text-neutral-600">No encontramos números disponibles.</p>
        ) : (
          <ul aria-label="Resultados de búsqueda" className="flex max-h-48 flex-wrap justify-center gap-1.5 overflow-y-auto">
            {results.map((n) => {
              const on = selected.has(n)
              return (
                <li key={n}>
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => onToggle(n)}
                    className={`rounded-lg border px-3 py-1.5 text-sm font-semibold tabular-nums ${
                      on ? 'border-brand bg-brand text-brand-contrast' : 'border-neutral-300 bg-white text-neutral-900'
                    }`}
                  >
                    {formatNumber(n, digits)}
                  </button>
                </li>
              )
            })}
          </ul>
        )
      ) : null}
    </section>
  )
}
