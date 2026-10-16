'use client'

import { useMemo } from 'react'
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type OnChangeFn,
  type RowSelectionState,
} from '@tanstack/react-table'
import { formatPhone } from '@/lib/domain/phone'
import { utcToZonedLocal } from '@/lib/domain/dates'
import { sourceLabel } from '@/lib/admin/dashboard-format'
import type { TicketItem } from '@/lib/admin/ticket-list'
import { StatusBadge, ticketLabel } from './shared'

export const rowId = (t: { number: number; sign: number }) => `${t.sign}-${t.number}`

export function dateText(iso: string | null, timeZone: string) {
  if (!iso) return '—'
  const [d, t] = utcToZonedLocal(iso, timeZone).split('T')
  if (!d) return '—'
  const [y, m, day] = d.split('-')
  return `${day}/${m}/${y.slice(2)} ${t}`
}

const CHECKBOX = 'size-4 cursor-pointer accent-brand align-middle'

/** Tabla de boletos (TanStack, paginación del servidor) con selección múltiple de la página. */
export function TicketsTable({
  items,
  digits,
  timeZone,
  phoneFormat,
  rowSelection,
  onRowSelectionChange,
}: {
  items: TicketItem[]
  digits: number
  timeZone: string
  phoneFormat: 'north' | 'center'
  rowSelection: RowSelectionState
  onRowSelectionChange: OnChangeFn<RowSelectionState>
}) {
  const columns = useMemo<ColumnDef<TicketItem>[]>(
    () => [
      {
        id: 'select',
        header: ({ table }) => (
          <input
            type="checkbox"
            aria-label="Seleccionar todos los de la página"
            className={CHECKBOX}
            checked={table.getIsAllRowsSelected()}
            ref={(el) => {
              if (el) el.indeterminate = table.getIsSomeRowsSelected()
            }}
            onChange={table.getToggleAllRowsSelectedHandler()}
          />
        ),
        cell: ({ row }) => (
          <input
            type="checkbox"
            aria-label={`Seleccionar ${ticketLabel(row.original.number, row.original.sign, digits)}`}
            className={CHECKBOX}
            checked={row.getIsSelected()}
            onChange={row.getToggleSelectedHandler()}
          />
        ),
      },
      {
        id: 'numero',
        header: 'Número',
        cell: ({ row }) => <span className="font-semibold tabular-nums">{ticketLabel(row.original.number, row.original.sign, digits)}</span>,
      },
      { id: 'estado', header: 'Estado', cell: ({ row }) => <StatusBadge status={row.original.status} /> },
      {
        id: 'titular',
        header: 'Titular',
        cell: ({ row }) => [row.original.name, row.original.last_name].filter(Boolean).join(' ') || '—',
      },
      {
        id: 'telefono',
        header: 'Teléfono',
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums">
            {/^\d{10}$/.test(row.original.phone) ? formatPhone(row.original.phone, phoneFormat) : row.original.phone}
          </span>
        ),
      },
      { id: 'estado_mx', header: 'Estado (MX)', cell: ({ row }) => row.original.state || '—' },
      { id: 'vendedor', header: 'Vendedor', cell: ({ row }) => row.original.seller_name || '—' },
      { id: 'origen', header: 'Origen', cell: ({ row }) => sourceLabel(row.original.source) },
      { id: 'folio', header: 'Folio', cell: ({ row }) => <span className="font-mono text-xs">{row.original.folio || '—'}</span> },
      {
        id: 'apartado',
        header: 'Apartado',
        cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{dateText(row.original.reserved_at, timeZone)}</span>,
      },
      {
        id: 'pagado',
        header: 'Pagado',
        cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{dateText(row.original.paid_at, timeZone)}</span>,
      },
      {
        id: 'comentario',
        header: 'Comentario',
        cell: ({ row }) =>
          row.original.admin_comment ? (
            <span className="line-clamp-2 block min-w-40 max-w-56 whitespace-normal text-neutral-700" title={row.original.admin_comment}>
              {row.original.admin_comment}
            </span>
          ) : (
            '—'
          ),
      },
    ],
    [digits, timeZone, phoneFormat],
  )

  // TanStack Table devuelve funciones no memoizables; el React Compiler lo sabe y omite este componente.
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: items,
    columns,
    getRowId: rowId,
    getCoreRowModel: getCoreRowModel(),
    state: { rowSelection },
    onRowSelectionChange,
    enableRowSelection: true,
  })

  return (
    <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
      <table className="w-full text-sm">
        <thead>
          {table.getHeaderGroups().map((hg) => (
            <tr key={hg.id} className="border-b border-neutral-200 bg-neutral-50 text-xs text-neutral-500">
              {hg.headers.map((h) => (
                <th key={h.id} scope="col" className="whitespace-nowrap px-3 py-2.5 text-left font-medium">
                  {flexRender(h.column.columnDef.header, h.getContext())}
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody className="divide-y divide-neutral-100">
          {table.getRowModel().rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="px-4 py-10 text-center text-neutral-500">
                No hay boletos con estos filtros.
              </td>
            </tr>
          ) : (
            table.getRowModel().rows.map((row) => (
              <tr key={row.id} data-selected={row.getIsSelected() || undefined} className={row.getIsSelected() ? 'bg-brand-soft' : 'hover:bg-neutral-50'}>
                {row.getVisibleCells().map((cell) => (
                  <td key={cell.id} className="whitespace-nowrap px-3 py-2 align-middle">
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  )
}
