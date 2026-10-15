import type { PublicTenant } from '@/lib/tenant'
import { Logo } from '@/components/public/Logo'

/** Logo + nombre del cliente + etiqueta "Panel". */
export function TenantBrand({ tenant, size = 36, className = '' }: { tenant: PublicTenant; size?: number; className?: string }) {
  return (
    <div className={`flex min-w-0 items-center gap-3 ${className}`}>
      <Logo tenant={tenant} size={size} className="shrink-0 ring-1 ring-neutral-200" />
      <div className="min-w-0 leading-tight">
        <p className="truncate font-semibold text-neutral-900">{tenant.name}</p>
        <p className="text-xs font-medium tracking-wide text-neutral-500 uppercase">Panel</p>
      </div>
    </div>
  )
}
