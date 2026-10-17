import Link from 'next/link'
import { formatReservedAt } from '@/lib/domain/dates'
import { raffleStatus, type RaffleStatus } from '@/lib/admin/raffle-status'
import type { RaffleListRow } from '@/lib/admin/raffles'

const nf = (n: number) => n.toLocaleString('es-MX')

const STATUS_CLASS: Record<RaffleStatus, string> = {
  Activa: 'bg-emerald-100 text-emerald-800',
  Cerrada: 'bg-neutral-200 text-neutral-700',
  Oculta: 'bg-amber-100 text-amber-800',
}

function StatusBadge({ status }: { status: RaffleStatus }) {
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_CLASS[status]}`}>{status}</span>
}

function drawText(r: RaffleListRow, timeZone: string): string {
  if (r.draw_date) return formatReservedAt(new Date(r.draw_date), timeZone)
  return r.date_mode === 'SOLD_OUT' ? 'Al agotarse' : 'Sin fecha'
}

/** Lista de rifas del panel: tabla en escritorio, tarjetas en móvil. */
export function RafflesTable({ raffles, timeZone, now }: { raffles: RaffleListRow[]; timeZone: string; now: Date }) {
  return (
    <>
      <div className="hidden overflow-hidden rounded-xl border border-neutral-200 bg-white md:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-neutral-200 bg-neutral-50 text-xs text-neutral-500">
              <th scope="col" className="px-4 py-2.5 text-left font-medium">Código</th>
              <th scope="col" className="px-4 py-2.5 text-left font-medium">Nombre</th>
              <th scope="col" className="px-4 py-2.5 text-left font-medium">Sorteo</th>
              <th scope="col" className="px-4 py-2.5 text-left font-medium">Estado</th>
              <th scope="col" className="px-4 py-2.5 text-right font-medium">Vendidos</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {raffles.map((r) => (
              <tr key={r.id} className="hover:bg-neutral-50">
                <td className="px-4 py-3 font-semibold">
                  <Link href={`/admin/rifas/${r.id}`} className="text-brand-text hover:underline">
                    {r.code}
                  </Link>
                </td>
                <td className="px-4 py-3">{r.name}</td>
                <td className="px-4 py-3 text-neutral-600">{drawText(r, timeZone)}</td>
                <td className="px-4 py-3">
                  <StatusBadge status={raffleStatus(r, now)} />
                </td>
                <td className="px-4 py-3 text-right tabular-nums">
                  {r.sold === null ? '—' : nf(r.sold)} / {nf(r.total_tickets)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-3 md:hidden">
        {raffles.map((r) => (
          <li key={r.id}>
            <Link href={`/admin/rifas/${r.id}`} className="block rounded-xl border border-neutral-200 bg-white p-4 hover:border-brand">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-brand-text">{r.code}</span>
                <StatusBadge status={raffleStatus(r, now)} />
              </div>
              <p className="mt-1 text-sm">{r.name}</p>
              <div className="mt-2 flex justify-between text-xs text-neutral-600">
                <span>{drawText(r, timeZone)}</span>
                <span className="tabular-nums">
                  {r.sold === null ? '—' : nf(r.sold)} / {nf(r.total_tickets)} vendidos
                </span>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </>
  )
}
