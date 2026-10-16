import { formatMoney } from '@/lib/domain/selection'
import { countdownText, percent, sourceLabel } from '@/lib/admin/dashboard-format'
import type { Dashboard, PanelRaffle } from '@/lib/admin/dashboard'
import type { Role } from '@/lib/admin/member'
import { StatCard } from './StatCard'

const nf = (n: number) => n.toLocaleString('es-MX')

export function DashboardView({ raffle, data, role, now }: { raffle: PanelRaffle; data: Dashboard; role: Role; now: Date }) {
  const isSeller = role === 'seller'
  const pct = percent(data.paid, data.total)
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">
          {raffle.code} <span className="font-normal text-neutral-600">{raffle.name}</span>
          {!raffle.is_ready_for_sale ? (
            <span className="ml-2 rounded-full bg-neutral-200 px-2 py-0.5 align-middle text-xs font-medium">Oculta</span>
          ) : null}
        </h2>
        <p className="text-sm font-medium text-neutral-700">{countdownText(raffle, now)}</p>
      </div>

      <section aria-label="Resumen" className="space-y-3">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label="Vendidos" testId="paid" value={nf(data.paid)} hint="Pagados" />
          <StatCard label="Apartados" testId="reserved" value={nf(data.reserved)} />
          <StatCard label="En revisión" testId="in-review" value={nf(data.in_review)} />
          {isSeller ? null : <StatCard label="Libres" testId="free" value={nf(data.free)} />}
          <StatCard label="$ Confirmado" testId="confirmed" value={formatMoney(data.confirmed_amount)} />
          <StatCard label="$ Pendiente" testId="pending" value={formatMoney(data.pending_amount)} />
          <StatCard
            label="Comprobantes pendientes"
            testId="pending-proofs"
            value={nf(data.pending_proofs)}
            href="/admin/comprobantes"
            tone={data.pending_proofs > 0 ? 'warn' : 'default'}
          />
        </div>
      </section>

      {isSeller ? null : (
        <section aria-label="Avance" className="rounded-xl border border-neutral-200 bg-white p-4">
          <div className="mb-2 flex items-baseline justify-between text-sm">
            <span className="font-medium">Avance de ventas</span>
            <span className="tabular-nums text-neutral-600">
              {nf(data.paid)} / {nf(data.total)} ({pct}%)
            </span>
          </div>
          <div
            role="progressbar"
            aria-label="Avance de ventas"
            aria-valuemin={0}
            aria-valuemax={data.total}
            aria-valuenow={data.paid}
            className="h-3 overflow-hidden rounded-full bg-neutral-200"
          >
            <div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} />
          </div>
        </section>
      )}

      <div className={`grid gap-4 ${isSeller ? '' : 'lg:grid-cols-2'}`}>
        {isSeller ? null : (
          <Table title="Por vendedor" head={['Vendedor', 'Apartados', 'Vendidos']}>
            {data.by_seller.map((s) => (
              <tr key={s.seller_id ?? 'none'}>
                <td className="py-2 pr-3">{s.name ?? 'Sin vendedor'}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{nf(s.reserved)}</td>
                <td className="py-2 text-right tabular-nums">{nf(s.paid)}</td>
              </tr>
            ))}
          </Table>
        )}
        <Table title="Por origen" head={['Origen', 'Boletos']}>
          {data.by_source.map((s) => (
            <tr key={s.source ?? 'direct'}>
              <td className="py-2 pr-3">{sourceLabel(s.source)}</td>
              <td className="py-2 text-right tabular-nums">{nf(s.count)}</td>
            </tr>
          ))}
        </Table>
      </div>
    </div>
  )
}

function Table({ title, head, children }: { title: string; head: string[]; children: React.ReactNode }) {
  const rows = Array.isArray(children) ? children : [children]
  return (
    <section aria-label={title} className="rounded-xl border border-neutral-200 bg-white p-4">
      <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-neutral-600">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-sm text-neutral-500">Sin datos todavía.</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-neutral-200 text-xs text-neutral-500">
              {head.map((h, i) => (
                <th key={h} scope="col" className={`py-1.5 font-medium ${i === 0 ? 'pr-3 text-left' : 'pr-3 text-right last:pr-0'}`}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">{children}</tbody>
        </table>
      )}
    </section>
  )
}
