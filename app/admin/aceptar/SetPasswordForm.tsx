'use client'

import { useActionState } from 'react'
import { setPassword, type FormState } from '@/lib/admin/auth-actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export function SetPasswordForm({ email }: { email: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(setPassword, {})
  return (
    <form action={action} className="space-y-4">
      {/* Para que el gestor de contraseñas asocie la nueva contraseña al correo. */}
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
      <p className="text-sm text-neutral-600">
        Cuenta: <span className="font-medium text-neutral-900">{email}</span>
      </p>
      <div className="space-y-2">
        <Label htmlFor="password">Nueva contraseña</Label>
        <Input id="password" name="password" type="password" autoComplete="new-password" required className="h-10" />
        <p className="text-xs text-neutral-500">Mínimo 10 caracteres.</p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="confirm">Confirmar contraseña</Label>
        <Input id="confirm" name="confirm" type="password" autoComplete="new-password" required className="h-10" />
      </div>
      {state.error ? (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {state.error}
        </p>
      ) : null}
      <Button type="submit" className="h-10 w-full" disabled={pending}>
        {pending ? 'Guardando…' : 'Guardar y entrar'}
      </Button>
    </form>
  )
}
