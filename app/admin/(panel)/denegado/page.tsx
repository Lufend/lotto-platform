import { Suspense } from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { ShieldX } from 'lucide-react'
import { requireMember } from '@/lib/admin/session'
import { Button } from '@/components/ui/button'
import { PageSkeleton } from '@/components/admin/PageHeader'

export const metadata: Metadata = { title: 'Acceso denegado' }

/** Destino de `requireMember(roles)` cuando el rol del miembro no alcanza para la sección. */
export default function DeniedPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Denied />
    </Suspense>
  )
}

async function Denied() {
  await requireMember()
  return (
    <div className="mx-auto mt-10 max-w-md rounded-xl border border-neutral-200 bg-white p-8 text-center">
      <ShieldX className="mx-auto mb-3 size-10 text-neutral-400" aria-hidden />
      <h1 className="text-xl font-semibold">Acceso denegado</h1>
      <p className="mt-2 text-sm text-neutral-600">Tu cuenta no tiene permiso para ver esta sección.</p>
      <Button asChild className="mt-6">
        <Link href="/admin">Volver al inicio</Link>
      </Button>
    </div>
  )
}
