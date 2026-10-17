import { Suspense } from 'react'
import type { Metadata } from 'next'
import { getTenant } from '@/lib/tenant'
import { AuthCard, AuthCardSkeleton, AuthFrame } from '@/components/admin/AuthCard'
import { RecoverForm } from '@/components/admin/RecoverForm'
import { requestRecovery } from '@/lib/admin/auth-actions'
import { ADMIN_LOGIN } from '@/lib/admin/paths'

export const metadata: Metadata = { title: 'Recuperar contraseña' }

/** "¿Olvidaste tu contraseña?": manda el enlace a `/admin/aceptar` de este cliente (respuesta siempre neutra). */
export default function RecoverPage() {
  return (
    <AuthFrame>
      <Suspense fallback={<AuthCardSkeleton />}>
        <RecoverCard />
      </Suspense>
    </AuthFrame>
  )
}

async function RecoverCard() {
  const tenant = await getTenant()
  return (
    <AuthCard tenant={tenant} title="Recuperar contraseña" description="Te enviaremos un enlace para definir una nueva contraseña.">
      <RecoverForm request={requestRecovery} loginHref={ADMIN_LOGIN} />
    </AuthCard>
  )
}
