import { Suspense } from 'react'
import { getTenant } from '@/lib/tenant'
import { requireMember } from '@/lib/admin/session'
import { AdminHeader } from '@/components/admin/AdminHeader'
import { AdminNav } from '@/components/admin/AdminNav'
import { TenantBrand } from '@/components/admin/TenantBrand'

/**
 * Estructura del panel con sesión: barra lateral (escritorio) / menú (móvil) y encabezado.
 * La sesión es dato de request: todo va dentro de `<Suspense>` (Cache Components).
 * Cada página envuelve su propio contenido en `<Suspense>` (no basta este ni un `loading.tsx`):
 * en la navegación entre secciones este layout ya está montado y solo se vuelve a renderizar la página.
 */
export default function PanelLayout({ children }: LayoutProps<'/admin'>) {
  return (
    <Suspense fallback={<ShellSkeleton />}>
      <PanelShell>{children}</PanelShell>
    </Suspense>
  )
}

async function PanelShell({ children }: { children: React.ReactNode }) {
  const [member, tenant] = await Promise.all([requireMember(), getTenant()])
  return (
    <div className="flex min-h-dvh flex-1">
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-neutral-200 bg-white md:flex">
        <TenantBrand tenant={tenant} className="h-14 border-b border-neutral-200 px-5" size={32} />
        <AdminNav role={member.role} variant="sidebar" />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <AdminHeader tenant={tenant} member={member} />
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 md:px-8 md:py-8">{children}</main>
      </div>
    </div>
  )
}

function ShellSkeleton() {
  return (
    <div aria-hidden className="flex min-h-dvh flex-1">
      <div className="hidden w-60 shrink-0 border-r border-neutral-200 bg-white md:block" />
      <div className="flex flex-1 flex-col">
        <div className="h-14 border-b border-neutral-200 bg-white" />
      </div>
    </div>
  )
}
