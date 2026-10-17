'use client'

import { useEffect, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import type { RowSelectionState } from '@tanstack/react-table'
import { ChevronLeft, ChevronRight, Download, Loader2, Plus, Search, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SOURCE_LABEL } from '@/lib/admin/dashboard-format'
import { MESSAGES } from '@/lib/domain/messages'
import { PAGE_SIZE, STATUS_LABEL, ticketQuery, type TicketFilters, type TicketItem, type TicketKey } from '@/lib/admin/ticket-list'
import type { Role } from '@/lib/admin/member'
import { TicketsTable, rowId } from './TicketsTable'
import { BulkActionDialog, type BulkKind } from './BulkActionDialog'
import { ManualReserveDialog } from './ManualReserveDialog'
import { ImportDialog } from './ImportDialog'
import { SELECT_CLASS, type RaffleInfo } from './shared'

const nf = (n: number) => n.toLocaleString('es-MX')

const SESSION_EXPIRED = 'Tu sesión expiró, vuelve a iniciar sesión.'

/**
 * Pantalla de Boletos (cliente). Filtros y página viven en la URL (la tabla se pinta en el servidor);
 * la selección es estado local y se reinicia al cambiar de página o filtros (la página monta con `key`).
 */
export function TicketsView({
  raffle,
  role,
  items,
  total,
  page,
  filters,
  sellers,
  timeZone,
  phoneFormat,
  states,
  stateRequired,
}: {
  raffle: RaffleInfo
  role: Role
  items: TicketItem[]
  total: number
  page: number
  filters: TicketFilters
  sellers: { id: string; name: string }[]
  timeZone: string
  phoneFormat: 'north' | 'center'
  states: readonly string[]
  stateRequired: boolean
}) {
  const router = useRouter()
  const [navigating, startNav] = useTransition()
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({})
  const [q, setQ] = useState(filters.q ?? '')
  const [bulk, setBulk] = useState<BulkKind | null>(null)
  const [dialog, setDialog] = useState<'manual' | 'import' | null>(null)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const isAdmin = role !== 'seller'

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const selected: TicketKey[] = items.filter((t) => rowSelection[rowId(t)]).map((t) => ({ number: t.number, sign: t.sign }))
  const href = (f: TicketFilters, p = 1) => `/admin/boletos?${ticketQuery(raffle.code, f, p)}`
  const go = (f: TicketFilters, p = 1) => startNav(() => router.push(href(f, p)))
  const setFilter = <K extends keyof TicketFilters>(k: K, v: string) => go({ ...filters, [k]: v || null })
  const hasFilters = !!(filters.status || filters.seller || filters.source || filters.q)

  // Página fuera de rango (p. ej. tras liberar los últimos boletos de la última página): ir a la última válida.
  const outOfRange = items.length === 0 && total > 0 && page > pages
  const lastHref = href(filters, pages)
  useEffect(() => {
    if (outOfRange) startNav(() => router.replace(lastHref))
  }, [outOfRange, lastHref, router])

  const exportHref = `/admin/boletos/export?${ticketQuery(raffle.code, filters)}`
  /**
   * Exportar descarga con fetch: un error (sesión, permiso, rifa, corte a la mitad) se muestra en pantalla en
   * lugar de bajar un archivo con el mensaje. El enlace conserva el href (abrir en otra pestaña sigue sirviendo).
   */
  const onExport = async (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    if (exporting) return
    setExportError(null)
    setExporting(true)
    try {
      // Sin seguir redirecciones: con la sesión vencida el proxy manda al login y `fetch` guardaría su HTML como CSV.
      const res = await fetch(exportHref, { cache: 'no-store', redirect: 'manual' })
      if (res.type === 'opaqueredirect' || res.redirected || res.status === 401) {
        setExportError(SESSION_EXPIRED)
        return
      }
      if (!res.ok) {
        const isText = (res.headers.get('content-type') ?? '').startsWith('text/plain')
        const msg = isText ? (await res.text().catch(() => '')).trim().slice(0, 200) : ''
        setExportError(msg || MESSAGES.internal)
        return
      }
      // Solo un CSV se guarda como CSV (cualquier otra respuesta, p. ej. una página HTML, es un error).
      if (!(res.headers.get('content-type') ?? '').startsWith('text/csv')) {
        setExportError(MESSAGES.internal)
        return
      }
      // Si el servidor corta el flujo a la mitad, `blob()` falla: no se guarda un CSV incompleto.
      const blob = await res.blob()
      const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'boletos.csv'
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 0)
    } catch {
      setExportError('No se pudo completar la exportación. Intenta de nuevo.')
    } finally {
      setExporting(false)
    }
  }

  const onBulkDone = (message: string) => {
    setBulk(null)
    setRowSelection({})
    toast.success(message)
  }

  const from = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1
  const to = Math.min(total, page * PAGE_SIZE)

  return (
    <div className="space-y-4">
      {isAdmin ? (
        <div className="flex flex-wrap gap-2">
          <Button className="h-9" onClick={() => setDialog('manual')}>
            <Plus aria-hidden /> Apartado manual
          </Button>
          <Button variant="outline" className="h-9 bg-white" onClick={() => setDialog('import')}>
            <Upload aria-hidden /> Importar CSV
          </Button>
          <Button asChild variant="outline" className="h-9 bg-white">
            <a href={exportHref} download onClick={onExport} aria-busy={exporting || undefined}>
              {exporting ? <Loader2 className="animate-spin" aria-hidden /> : <Download aria-hidden />}
              {exporting ? 'Exportando…' : 'Exportar CSV'}
            </a>
          </Button>
        </div>
      ) : null}
      {exportError ? (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          No se pudo exportar: {exportError}
        </p>
      ) : null}

      <form
        role="search"
        aria-label="Filtros"
        className="grid gap-3 rounded-xl border border-neutral-200 bg-white p-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))_auto]"
        onSubmit={(e) => {
          e.preventDefault()
          go({ ...filters, q: q.trim() || null })
        }}
      >
        <div className="space-y-1">
          <Label htmlFor="f-q">Buscar</Label>
          <div className="flex gap-2">
            <Input
              id="f-q"
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Número, teléfono o nombre"
              maxLength={100}
              className="h-9 bg-white"
            />
            <Button type="submit" variant="outline" className="h-9" aria-label="Aplicar búsqueda">
              <Search aria-hidden />
            </Button>
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor="f-status">Estado</Label>
          <select id="f-status" className={SELECT_CLASS} value={filters.status ?? ''} onChange={(e) => setFilter('status', e.target.value)}>
            <option value="">Todos</option>
            {Object.entries(STATUS_LABEL).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </div>
        {isAdmin ? (
          <div className="space-y-1">
            <Label htmlFor="f-seller">Vendedor</Label>
            <select id="f-seller" className={SELECT_CLASS} value={filters.seller ?? ''} onChange={(e) => setFilter('seller', e.target.value)}>
              <option value="">Todos</option>
              {sellers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <div className="space-y-1">
          <Label htmlFor="f-source">Origen</Label>
          <select id="f-source" className={SELECT_CLASS} value={filters.source ?? ''} onChange={(e) => setFilter('source', e.target.value)}>
            <option value="">Todos</option>
            {Object.entries(SOURCE_LABEL).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-end">
          {hasFilters ? (
            <Button asChild variant="ghost" className="h-9">
              <Link href={href({ status: null, seller: null, source: null, q: null })}>Limpiar</Link>
            </Button>
          ) : null}
        </div>
      </form>

      <div
        role="toolbar"
        aria-label="Acciones con la selección"
        className="flex flex-wrap items-center gap-2 rounded-xl border border-neutral-200 bg-white px-3 py-2"
      >
        <span className="mr-auto text-sm text-neutral-600" aria-live="polite">
          {selected.length ? `${selected.length} seleccionados` : `${nf(total)} ${total === 1 ? 'boleto' : 'boletos'}`}
        </span>
        <Button size="sm" className="h-8" disabled={!selected.length} onClick={() => setBulk('paid')}>
          Marcar pagado
        </Button>
        {isAdmin ? (
          <>
            <Button size="sm" variant="destructive" className="h-8" disabled={!selected.length} onClick={() => setBulk('release')}>
              Liberar
            </Button>
            <Button size="sm" variant="outline" className="h-8" disabled={!selected.length} onClick={() => setBulk('reassign')}>
              Reasignar
            </Button>
          </>
        ) : null}
        <Button size="sm" variant="outline" className="h-8" disabled={!selected.length} onClick={() => setBulk('comment')}>
          Comentario
        </Button>
      </div>

      <div className={navigating ? 'opacity-60 transition-opacity' : undefined} aria-busy={navigating}>
        <TicketsTable
          items={items}
          digits={raffle.digits}
          timeZone={timeZone}
          phoneFormat={phoneFormat}
          rowSelection={rowSelection}
          onRowSelectionChange={setRowSelection}
        />
      </div>

      <nav aria-label="Paginación" className="flex flex-wrap items-center justify-between gap-2 text-sm text-neutral-600">
        <span>
          {total ? `${nf(from)}–${nf(to)} de ${nf(total)}` : 'Sin resultados'} · Página {nf(page)} de {nf(pages)}
        </span>
        <div className="flex gap-2">
          <Button variant="outline" className="h-9 bg-white" disabled={page <= 1 || navigating} onClick={() => go(filters, page - 1)}>
            <ChevronLeft aria-hidden /> Anterior
          </Button>
          <Button variant="outline" className="h-9 bg-white" disabled={page >= pages || navigating} onClick={() => go(filters, page + 1)}>
            Siguiente <ChevronRight aria-hidden />
          </Button>
        </div>
      </nav>

      {bulk ? (
        <BulkActionDialog
          kind={bulk}
          onClose={() => setBulk(null)}
          raffleId={raffle.id}
          items={selected}
          states={states}
          onDone={onBulkDone}
        />
      ) : null}
      {dialog === 'manual' ? (
        <ManualReserveDialog raffle={raffle} states={states} stateRequired={stateRequired} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === 'import' ? <ImportDialog raffle={raffle} onClose={() => setDialog(null)} /> : null}
    </div>
  )
}
