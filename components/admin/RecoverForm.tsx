'use client'

import { useActionState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RECOVERY_SENT } from '@/lib/admin/recovery-message'

type State = { sent?: boolean; error?: string; email?: string }

/**
 * "¿Olvidaste tu contraseña?" (panel y plataforma). Tras enviar muestra siempre el mismo aviso neutro
 * (`RECOVERY_SENT`), exista o no la cuenta.
 */
export function RecoverForm({
  request,
  loginHref,
}: {
  request: (prev: State, formData: FormData) => Promise<State>
  loginHref: string
}) {
  const [state, action, pending] = useActionState<State, FormData>(request, {})
  if (state.sent) {
    return (
      <div className="space-y-3">
        <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {RECOVERY_SENT}
        </p>
        <Link href={loginHref} className="text-sm font-medium text-brand-text underline-offset-4 hover:underline">
          Volver a iniciar sesión
        </Link>
      </div>
    )
  }
  return (
    <form action={action} className="space-y-4" noValidate>
      <div className="space-y-2">
        <Label htmlFor="email">Correo</Label>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="username"
          inputMode="email"
          required
          defaultValue={state.email ?? ''}
          className="h-10"
        />
      </div>
      {state.error ? (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {state.error}
        </p>
      ) : null}
      <Button type="submit" className="h-10 w-full" disabled={pending}>
        {pending ? 'Enviando…' : 'Enviar enlace'}
      </Button>
      <Link href={loginHref} className="block text-center text-sm font-medium text-brand-text underline-offset-4 hover:underline">
        Volver a iniciar sesión
      </Link>
    </form>
  )
}
