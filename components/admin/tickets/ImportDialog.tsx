'use client'

import { useState, useTransition } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { importTickets, type ImportSummary } from '@/lib/admin/actions/tickets'
import { IMPORT_COLUMNS, parseImportCsv, type ImportError, type ImportRow } from '@/lib/admin/csv'
import { IMPORT_CHUNK } from '@/lib/admin/ticket-list'
import { MESSAGES } from '@/lib/domain/messages'
import { formatNumber } from '@/lib/domain/opportunities'
import { FormError, ticketLabel, type RaffleInfo } from './shared'

const MAX_FILE_BYTES = 2 * 1024 * 1024
const PREVIEW_ROWS = 10
const SHOWN_ERRORS = 50

/** Importar CSV: vista previa con errores por línea → importación en bloques con resumen. */
export function ImportDialog({ raffle, onClose }: { raffle: RaffleInfo; onClose: () => void }) {
  const [pending, start] = useTransition()
  const [fileName, setFileName] = useState<string | null>(null)
  const [parsed, setParsed] = useState<{ rows: ImportRow[]; errors: ImportError[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [summary, setSummary] = useState<ImportSummary | null>(null)

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null)
    setParsed(null)
    setSummary(null)
    const file = e.target.files?.[0]
    if (!file) return
    setFileName(file.name)
    if (file.size > MAX_FILE_BYTES) {
      setError('El archivo es muy grande (máx 2 MB).')
      return
    }
    try {
      setParsed(parseImportCsv(await file.text(), raffle))
    } catch {
      setError('No se pudo leer el archivo.')
    }
  }

  const run = () => {
    if (!parsed?.rows.length) return
    // Ordenadas por teléfono: los apartados de un mismo cliente quedan en el mismo bloque.
    const rows = [...parsed.rows].sort((a, b) => a.phone.localeCompare(b.phone) || a.sign - b.sign || a.number - b.number)
    const total: ImportSummary = { reserved: 0, replaced: [], rejected: [], paid: 0, errors: [] }
    setError(null)
    start(async () => {
      for (let i = 0; i < rows.length; i += IMPORT_CHUNK) {
        setProgress({ done: i, total: rows.length })
        const chunk = rows.slice(i, i + IMPORT_CHUNK).map((r) => ({
          number: r.number,
          sign: r.sign,
          phone: r.phone,
          name: r.name,
          last_name: r.last_name,
          state: r.state,
          paid: r.paid,
        }))
        try {
          const res = await importTickets(raffle.id, chunk, i + IMPORT_CHUNK >= rows.length)
          if (!res.ok) {
            total.errors.push(`Filas ${i + 1}–${i + chunk.length}: ${res.error}`)
            continue
          }
          total.reserved += res.summary.reserved
          total.replaced.push(...res.summary.replaced)
          total.rejected.push(...res.summary.rejected)
          total.paid += res.summary.paid
          total.errors.push(...res.summary.errors)
        } catch {
          total.errors.push(`Filas ${i + 1}–${i + chunk.length}: ${MESSAGES.internal}`)
        }
      }
      setProgress(null)
      setSummary(total)
    })
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Importar CSV</DialogTitle>
          <DialogDescription>
            Aparta boletos de la rifa {raffle.code} desde un archivo CSV (separado por comas o punto y coma, UTF-8).
          </DialogDescription>
        </DialogHeader>

        {summary ? (
          <SummaryView summary={summary} digits={raffle.digits} />
        ) : (
          <div className="grid gap-4 text-sm">
            <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-3 text-xs text-neutral-700">
              <p className="font-medium">Columnas aceptadas (primera fila):</p>
              <p className="mt-1 font-mono">{IMPORT_COLUMNS.join(',')}</p>
              <ul className="mt-2 list-disc space-y-0.5 pl-4">
                <li>
                  Obligatorias: <b>numero</b>, <b>telefono</b> (10 dígitos) y <b>nombre</b>. Las demás son opcionales y el
                  orden no importa; otras columnas se ignoran (sirve un archivo exportado).
                </li>
                <li>
                  <b>signo</b>: número 1–12 o nombre (solo rifas por signo). <b>pagado</b>: si/no, 1/0, true/false.
                </li>
                <li>Cada teléfono queda como un apartado. Si un número ya está ocupado puede reemplazarse por otro libre.</li>
              </ul>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="import-file" className="text-sm font-medium">
                Archivo CSV
              </label>
              <input
                id="import-file"
                type="file"
                accept=".csv,text/csv"
                onChange={onFile}
                disabled={pending}
                className="block w-full text-sm file:mr-3 file:rounded-lg file:border file:border-neutral-300 file:bg-white file:px-3 file:py-1.5"
              />
            </div>
            {parsed ? <Preview parsed={parsed} digits={raffle.digits} fileName={fileName} /> : null}
            <FormError>{error}</FormError>
            {progress ? (
              <p role="status" className="text-neutral-600">
                Importando… {progress.done} de {progress.total} filas.
              </p>
            ) : null}
          </div>
        )}

        <DialogFooter className="m-0 rounded-none border-0 bg-transparent p-0">
          {summary ? (
            <Button type="button" className="h-9" onClick={onClose}>
              Listo
            </Button>
          ) : (
            <>
              <Button type="button" variant="outline" className="h-9" onClick={onClose} disabled={pending}>
                Cancelar
              </Button>
              <Button type="button" className="h-9" onClick={run} disabled={pending || !parsed?.rows.length}>
                {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
                {parsed?.rows.length ? `Importar ${parsed.rows.length} ${parsed.rows.length === 1 ? 'fila' : 'filas'}` : 'Importar'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Preview({ parsed, digits, fileName }: { parsed: { rows: ImportRow[]; errors: ImportError[] }; digits: number; fileName: string | null }) {
  const { rows, errors } = parsed
  return (
    <div className="grid gap-3">
      <p>
        <b>{fileName}</b>: {rows.length} {rows.length === 1 ? 'fila válida' : 'filas válidas'}
        {errors.length ? `, ${errors.length} con error (no se importan)` : ''}.
      </p>
      {rows.length ? (
        <div className="overflow-x-auto rounded-lg border border-neutral-200">
          <table className="w-full text-xs">
            <caption className="sr-only">Vista previa</caption>
            <thead className="bg-neutral-50 text-neutral-500">
              <tr>
                {['Línea', 'Número', 'Teléfono', 'Nombre', 'Estado', 'Pagado'].map((h) => (
                  <th key={h} scope="col" className="px-2 py-1.5 text-left font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {rows.slice(0, PREVIEW_ROWS).map((r) => (
                <tr key={r.line}>
                  <td className="px-2 py-1.5 tabular-nums text-neutral-500">{r.line}</td>
                  <td className="px-2 py-1.5 font-mono">{ticketLabel(r.number, r.sign, digits)}</td>
                  <td className="px-2 py-1.5 tabular-nums">{r.phone}</td>
                  <td className="px-2 py-1.5">{`${r.name} ${r.last_name}`.trim()}</td>
                  <td className="px-2 py-1.5">{r.state || '—'}</td>
                  <td className="px-2 py-1.5">{r.paid ? 'Sí' : 'No'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > PREVIEW_ROWS ? <p className="px-2 py-1.5 text-xs text-neutral-500">… y {rows.length - PREVIEW_ROWS} más.</p> : null}
        </div>
      ) : null}
      {errors.length ? (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
          <p className="font-medium">Errores</p>
          <ul className="mt-1 space-y-0.5">
            {errors.slice(0, SHOWN_ERRORS).map((e, i) => (
              <li key={i}>
                {e.line ? `Línea ${e.line}: ` : ''}
                {e.message}
              </li>
            ))}
            {errors.length > SHOWN_ERRORS ? <li>… y {errors.length - SHOWN_ERRORS} más.</li> : null}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

function SummaryView({ summary, digits }: { summary: ImportSummary; digits: number }) {
  const stats = [
    ['Apartados', summary.reserved],
    ['Reemplazados', summary.replaced.length],
    ['Rechazados', summary.rejected.length],
    ['Pagados', summary.paid],
    ['Errores', summary.errors.length],
  ] as const
  return (
    <div className="grid gap-3 text-sm" role="status" aria-label="Resumen de la importación">
      <dl className="grid grid-cols-5 gap-2">
        {stats.map(([label, n]) => (
          <div key={label} className="rounded-lg border border-neutral-200 bg-white p-2 text-center">
            <dt className="text-xs text-neutral-500">{label}</dt>
            <dd className="text-lg font-semibold tabular-nums">{n}</dd>
          </div>
        ))}
      </dl>
      {summary.replaced.length ? (
        <p className="text-xs text-neutral-700">
          Reemplazados:{' '}
          <span className="font-mono">
            {summary.replaced
              .slice(0, 50)
              .map((r) => `${formatNumber(r.original, digits)} → ${formatNumber(r.replacement, digits)}`)
              .join(', ')}
          </span>
        </p>
      ) : null}
      {summary.rejected.length ? (
        <p className="text-xs text-neutral-700">
          Rechazados (ocupados): <span className="font-mono">{summary.rejected.slice(0, 50).map((n) => formatNumber(n, digits)).join(', ')}</span>
        </p>
      ) : null}
      {summary.errors.length ? (
        <ul className="space-y-0.5 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
          {summary.errors.slice(0, SHOWN_ERRORS).map((e, i) => (
            <li key={i}>{e}</li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
