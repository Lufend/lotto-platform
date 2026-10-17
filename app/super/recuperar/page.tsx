import type { Metadata } from 'next'
import { AuthFrame } from '@/components/admin/AuthCard'
import { RecoverForm } from '@/components/admin/RecoverForm'
import { SuperAuthCard } from '@/components/super/SuperAuthCard'
import { superRequestRecovery } from '@/lib/super/actions/auth'
import { SUPER_LOGIN } from '@/lib/super/paths'

export const metadata: Metadata = { title: 'Recuperar contraseña' }

/** "¿Olvidaste tu contraseña?" de la plataforma: enlace a `/super/aceptar` (respuesta siempre neutra). */
export default function SuperRecoverPage() {
  return (
    <AuthFrame>
      <SuperAuthCard title="Recuperar contraseña" description="Te enviaremos un enlace para definir una nueva contraseña.">
        <RecoverForm request={superRequestRecovery} loginHref={SUPER_LOGIN} />
      </SuperAuthCard>
    </AuthFrame>
  )
}
