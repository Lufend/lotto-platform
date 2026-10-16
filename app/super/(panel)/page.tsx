import { Suspense } from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Plus } from 'lucide-react'
import { requireSuperadmin } from '@/lib/super/session'
import { getPlatformMetrics } from '@/lib/super/tenants'
import { logApiError } from '@/lib/api/errors'
import { formatMoney } from '@/lib/domain/selection'
import { PageHeader, PageSkeleton } from '@/components/admin/PageHeader'
import { StatCard } from '@/components/admin/dashboard/StatCard'
import { Button } from '@/components/ui/button'

export const metadata: Metadata = { title: 'Inicio' }

const nf = (n: number) => n.toLocaleString('es-MX')

export default function SuperHomePage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  await requireSuperadmin()
  const m = await getPlatformMetrics().catch((err) => {
    logApiError('super_metrics', err)
    return null
  })
  return (
    <>
      <PageHeader
        title="Inicio"
        description="Métricas globales de todos los clientes."
        actions={
          <Button asChild>
            <Link href="/super/clientes/nuevo">
              <Plus aria-hidden /> Nuevo cliente
            </Link>
          </Button>
        }
      />
      {m === null ? (
        <div role="alert" className="rounded-xl border border-neutral-300 bg-white p-8 text-center text-sm text-neutral-600">
          No se pudieron cargar las métricas. Intenta de nuevo en unos minutos.
        </div>
      ) : (
        <section aria-label="Métricas" className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <StatCard label="Clientes activos" value={nf(m.tenants_active)} href="/super/clientes?estado=active" />
          <StatCard
            label="Clientes suspendidos"
            value={nf(m.tenants_suspended)}
            href="/super/clientes?estado=suspended"
            tone={m.tenants_suspended > 0 ? 'warn' : 'default'}
          />
          <StatCard label="Rifas activas" value={nf(m.raffles_active)} />
          <StatCard label="Comprobantes pendientes" value={nf(m.proofs_pending)} tone={m.proofs_pending > 0 ? 'warn' : 'default'} />
          <StatCard label="Boletos vendidos" value={nf(m.tickets_paid)} hint="Pagados" />
          <StatCard label="Boletos apartados" value={nf(m.tickets_reserved)} hint="Apartados y en revisión" />
          <StatCard label="$ Confirmado" value={formatMoney(m.money_confirmed)} hint="Boletos pagados" />
        </section>
      )}
    </>
  )
}
