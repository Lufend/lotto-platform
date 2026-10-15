import { Suspense } from 'react'
import type { Metadata } from 'next'
import { AdminTheme } from '@/components/admin/AdminTheme'
import { Toaster } from '@/components/ui/sonner'

export const metadata: Metadata = {
  title: { default: 'Panel', template: '%s · Panel' },
  robots: { index: false, follow: false },
}

/**
 * Panel de administración: árbol propio, fuera de `(public)`. Estilo claro y neutro
 * (`.admin-theme` acota la base de shadcn/ui) con el color de marca del cliente.
 */
export default function AdminLayout({ children }: LayoutProps<'/admin'>) {
  return (
    <div className="admin-theme flex min-h-dvh flex-1 flex-col bg-neutral-50 text-neutral-900">
      <Suspense fallback={null}>
        <AdminTheme />
      </Suspense>
      {children}
      <Toaster position="top-center" />
    </div>
  )
}
