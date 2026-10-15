import type { ReactNode } from 'react'
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card'
import type { PublicTenant } from '@/lib/tenant'
import { TenantBrand } from './TenantBrand'

/** Tarjeta centrada para las pantallas sin sesión del panel (login, aceptar invitación). */
export function AuthCard({
  tenant,
  title,
  description,
  children,
}: {
  tenant: PublicTenant
  title: string
  description?: string
  children: ReactNode
}) {
  return (
    <Card className="w-full max-w-sm bg-white">
      <CardHeader className="gap-4">
        <TenantBrand tenant={tenant} size={44} />
        <div className="space-y-1">
          <h1 className="text-xl leading-snug font-semibold">{title}</h1>
          {description ? <CardDescription>{description}</CardDescription> : null}
        </div>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  )
}

export function AuthFrame({ children }: { children: ReactNode }) {
  return <main className="flex flex-1 items-center justify-center px-4 py-10">{children}</main>
}

export function AuthCardSkeleton() {
  return <div aria-hidden className="h-96 w-full max-w-sm animate-pulse rounded-xl bg-white ring-1 ring-neutral-200" />
}
