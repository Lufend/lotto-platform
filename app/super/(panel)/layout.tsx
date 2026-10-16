import { Suspense } from 'react'
import { LogOut } from 'lucide-react'
import { requireSuperadmin } from '@/lib/super/session'
import { superLogout } from '@/lib/super/actions/auth'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { PlatformMark } from '@/components/super/PlatformMark'
import { SuperNav } from '@/components/super/SuperNav'

/**
 * Estructura del área de superadmin con sesión. La sesión es dato de request: va dentro de `<Suspense>`.
 * Cada página vuelve a llamar `requireSuperadmin()` y envuelve su contenido en su propio `<Suspense>`.
 */
export default function SuperPanelLayout({ children }: LayoutProps<'/super'>) {
  return (
    <Suspense fallback={<div aria-hidden className="h-14 border-b border-neutral-200 bg-white" />}>
      <Shell>{children}</Shell>
    </Suspense>
  )
}

async function Shell({ children }: { children: React.ReactNode }) {
  const me = await requireSuperadmin()
  return (
    <div className="flex min-h-dvh flex-1 flex-col">
      <header className="sticky top-0 z-30 border-b border-neutral-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex min-h-14 w-full max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2 md:px-8">
          <PlatformMark />
          <SuperNav />
          <div className="ml-auto flex min-w-0 items-center gap-3">
            <span className="hidden truncate text-sm text-neutral-600 lg:block">{me.email}</span>
            <Badge variant="secondary" className="hidden sm:inline-flex">
              Superadmin
            </Badge>
            <form action={superLogout}>
              <Button type="submit" variant="ghost" size="sm" aria-label="Cerrar sesión" className="text-neutral-700">
                <LogOut />
                <span className="hidden sm:inline">Cerrar sesión</span>
              </Button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 md:px-8 md:py-8">{children}</main>
    </div>
  )
}
