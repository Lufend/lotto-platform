import { Suspense } from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Plus } from 'lucide-react'
import { requireMember } from '@/lib/admin/session'
import { listTenantRaffles, tenantTimeZone } from '@/lib/admin/raffles'
import { PageHeader, PageSkeleton } from '@/components/admin/PageHeader'
import { RafflesTable } from '@/components/admin/raffles/RafflesTable'
import { Button } from '@/components/ui/button'

export const metadata: Metadata = { title: 'Rifas' }

export default function RafflesPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  const member = await requireMember(['admin', 'superadmin'])
  const [raffles, timeZone] = await Promise.all([listTenantRaffles(member.tenantId), tenantTimeZone(member.tenantId)])
  return (
    <>
      <PageHeader
        title="Rifas"
        description="Crea y configura las rifas del sitio."
        actions={
          <Button asChild className="h-9">
            <Link href="/admin/rifas/nueva">
              <Plus aria-hidden /> NUEVA RIFA
            </Link>
          </Button>
        }
      />
      {!raffles ? (
        <div role="alert" className="rounded-xl border border-neutral-300 bg-white p-8 text-center text-sm text-neutral-600">
          No se pudieron cargar las rifas. Intenta de nuevo en unos minutos.
        </div>
      ) : raffles.length === 0 ? (
        <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-8 text-center text-sm text-neutral-500">
          Todavía no hay rifas. Crea la primera con «NUEVA RIFA».
        </div>
      ) : (
        <RafflesTable raffles={raffles} timeZone={timeZone} now={new Date()} />
      )}
    </>
  )
}
