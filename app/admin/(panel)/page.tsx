import { Suspense } from 'react'
import { requireMember } from '@/lib/admin/session'
import { ROLE_LABEL } from '@/lib/admin/member'
import { PageHeader, PageSkeleton } from '@/components/admin/PageHeader'

/** Inicio del panel (los indicadores llegan en la tarea del tablero). */
export default function AdminHomePage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Home />
    </Suspense>
  )
}

async function Home() {
  const member = await requireMember()
  return (
    <>
      <PageHeader title="Inicio" description={`Sesión iniciada como ${ROLE_LABEL[member.role].toLowerCase()}.`} />
      <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-8 text-center text-sm text-neutral-500">
        Aquí verás el resumen de tus rifas.
      </div>
    </>
  )
}
