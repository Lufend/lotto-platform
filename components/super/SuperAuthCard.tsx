import type { ReactNode } from 'react'
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card'
import { PlatformMark } from '@/components/super/PlatformMark'

/** Tarjeta de las pantallas sin sesión de la plataforma (recuperar y definir contraseña). */
export function SuperAuthCard({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <Card className="w-full max-w-sm bg-white">
      <CardHeader className="gap-4">
        <PlatformMark />
        <div className="space-y-1">
          <h1 className="text-xl leading-snug font-semibold">{title}</h1>
          {description ? <CardDescription>{description}</CardDescription> : null}
        </div>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  )
}
