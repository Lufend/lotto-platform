import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { utcToZonedLocal } from '@/lib/domain/dates'
import { formatNumber } from '@/lib/domain/opportunities'
import { formatPhone } from '@/lib/domain/phone'
import { signName } from '@/lib/domain/signs'
import type { DrawRow } from '@/lib/admin/roulette'

function dateText(iso: string, timeZone: string) {
  const [d, t] = utcToZonedLocal(iso, timeZone).split('T')
  if (!d) return '—'
  const [y, m, day] = d.split('-')
  return `${day}/${m}/${y.slice(2)} ${t}`
}

/** Historial de giros de la rifa (titular completo y teléfono: solo en el panel). */
export function DrawHistory({
  draws,
  digits,
  timeZone,
  phoneFormat,
}: {
  draws: DrawRow[]
  digits: number
  timeZone: string
  phoneFormat: 'north' | 'center'
}) {
  return (
    <section aria-labelledby="draw-history-title" className="mt-8 space-y-3">
      <h2 id="draw-history-title" className="text-lg font-semibold">
        Historial de giros
      </h2>
      {draws.length === 0 ? (
        <p className="rounded-xl border border-dashed border-neutral-300 bg-white p-6 text-center text-sm text-neutral-500">
          Todavía no hay giros en esta rifa.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
          <Table aria-labelledby="draw-history-title">
            <TableHeader>
              <TableRow>
                <TableHead>Fecha</TableHead>
                <TableHead>Número</TableHead>
                <TableHead>Titular</TableHead>
                <TableHead>Teléfono</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {draws.map((d) => {
                const sign = signName(d.sign)
                return (
                  <TableRow key={d.id}>
                    <TableCell className="whitespace-nowrap tabular-nums">{dateText(d.createdAt, timeZone)}</TableCell>
                    <TableCell className="whitespace-nowrap font-semibold tabular-nums">
                      {formatNumber(d.number, digits)}
                      {sign ? <span className="ml-1 font-normal text-neutral-500">· {sign}</span> : null}
                    </TableCell>
                    <TableCell>
                      {d.holder ? (
                        d.holder.name
                      ) : (
                        <span className="text-neutral-500">
                          {d.holderMasked || 'Sin nombre'}
                          {d.contactDeleted ? <span className="text-xs"> (contacto eliminado)</span> : null}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">
                      {d.holder ? (/^\d{10}$/.test(d.holder.phone) ? formatPhone(d.holder.phone, phoneFormat) : d.holder.phone) : '—'}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  )
}
