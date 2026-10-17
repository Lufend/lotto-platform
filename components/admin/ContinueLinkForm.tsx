'use client'

import { useFormStatus } from 'react-dom'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { AcceptOtpType } from '@/lib/admin/accept'

function Submit() {
  const { pending } = useFormStatus()
  return (
    <Button type="submit" className="h-10 w-full" disabled={pending}>
      {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
      Continuar
    </Button>
  )
}

/**
 * Paso "Continuar" de los enlaces de invitación y recuperación (panel y plataforma). Abrir el enlace (GET) no lo
 * consume: los escáneres de correo lo abren antes que la persona. El envío (POST, Server Action) lo verifica
 * con `verifyOtp` y deja la cookie de 15 min para definir la contraseña.
 */
export function ContinueLinkForm({
  action,
  tokenHash,
  type,
}: {
  action: (formData: FormData) => Promise<void>
  tokenHash: string
  type: AcceptOtpType
}) {
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="token_hash" value={tokenHash} />
      <input type="hidden" name="type" value={type} />
      <p className="text-sm text-neutral-700">
        {type === 'invite' ? 'Pulsa Continuar para aceptar la invitación.' : 'Pulsa Continuar para restablecer tu contraseña.'}
      </p>
      <Submit />
    </form>
  )
}
