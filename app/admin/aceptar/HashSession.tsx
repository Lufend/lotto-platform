'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createBrowserSupabase } from '@/lib/supabase/browser'
import { markLinkVerified } from '@/lib/admin/auth-actions'

/**
 * Enlaces de invitación con flujo implícito: Supabase redirige con `#access_token=…&refresh_token=…`
 * (el fragmento no llega al servidor). Se guarda la sesión en cookies y se recarga la página.
 */
export function HashSession({ linkError }: { linkError: boolean }) {
  const router = useRouter()
  const [status, setStatus] = useState<'checking' | 'invalid'>('checking')

  useEffect(() => {
    const hash = new URLSearchParams(window.location.hash.slice(1))
    const access_token = hash.get('access_token')
    const refresh_token = hash.get('refresh_token')
    // Quita los tokens de la barra de direcciones e historial.
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname + window.location.search)
    const result =
      access_token && refresh_token
        ? createBrowserSupabase()
            .auth.setSession({ access_token, refresh_token })
            // El servidor confirma que la sesión viene de un enlace recién verificado (cookie de 15 min).
            .then(({ error }) => (error ? false : markLinkVerified()))
        : Promise.resolve(false)
    // Con sesión, el servidor vuelve a renderizar la página con el formulario de contraseña.
    void result.then((ok) => (ok ? router.refresh() : setStatus('invalid')))
  }, [router])

  if (status === 'checking' && !linkError) return <p className="text-sm text-neutral-600">Verificando el enlace…</p>
  return (
    <div className="space-y-3">
      <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
        El enlace no es válido o ya caducó. Pide al administrador una nueva invitación.
      </p>
      <Link href="/admin/login" className="text-sm font-medium text-brand underline-offset-4 hover:underline">
        Ir a iniciar sesión
      </Link>
    </div>
  )
}
