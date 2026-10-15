import { LogOut } from 'lucide-react'
import type { PublicTenant } from '@/lib/tenant'
import { ROLE_LABEL, type MemberContext } from '@/lib/admin/member'
import { logout } from '@/lib/admin/auth-actions'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Logo } from '@/components/public/Logo'
import { AdminNav } from './AdminNav'

/** Barra superior del panel: (móvil) menú + cliente; usuario, rol y "Cerrar sesión". */
export function AdminHeader({ tenant, member }: { tenant: PublicTenant; member: MemberContext }) {
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-neutral-200 bg-white/95 px-4 backdrop-blur md:px-8">
      <div className="flex min-w-0 items-center gap-2 md:hidden">
        <AdminNav role={member.role} variant="mobile" />
        <Logo tenant={tenant} size={28} className="shrink-0 ring-1 ring-neutral-200" />
        <span className="truncate text-sm font-semibold">{tenant.name}</span>
        <span className="text-[10px] font-medium tracking-wide text-neutral-500 uppercase">Panel</span>
      </div>
      <div className="ml-auto flex min-w-0 items-center gap-3">
        <span className="hidden truncate text-sm text-neutral-600 lg:block">{member.email}</span>
        <Badge variant="secondary" className="hidden sm:inline-flex">
          {ROLE_LABEL[member.role]}
        </Badge>
        <form action={logout}>
          <Button type="submit" variant="ghost" size="sm" aria-label="Cerrar sesión" className="text-neutral-700">
            <LogOut />
            <span className="hidden sm:inline">Cerrar sesión</span>
          </Button>
        </form>
      </div>
    </header>
  )
}
