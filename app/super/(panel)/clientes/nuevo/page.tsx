import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireSuperadmin } from '@/lib/super/session'
import { PageHeader, PageSkeleton } from '@/components/admin/PageHeader'
import { NewTenantForm } from '@/components/super/NewTenantForm'

export const metadata: Metadata = { title: 'Nuevo cliente' }

export default function NewTenantPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  await requireSuperadmin()
  return (
    <>
      <PageHeader
        title="Nuevo cliente"
        description="Crea el sitio, registra su dominio en Vercel e invita a su primer administrador."
      />
      <NewTenantForm />
    </>
  )
}
