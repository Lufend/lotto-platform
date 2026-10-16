import { createServerClient, type CookieOptions } from '@supabase/ssr'
import type { NextRequest, NextResponse } from 'next/server'

export type SessionRefresh = {
  /** Usuario validado contra Supabase Auth (`getUser()`), o null sin sesión válida. */
  userId: string | null
  /** Copia las cookies renovadas (y los headers anti-caché) a la respuesta. */
  apply: (response: NextResponse) => NextResponse
}

/**
 * Refresca la sesión de Supabase en el proxy (patrón de `@supabase/ssr` para Next):
 * `getUser()` renueva el token si caducó; las cookies nuevas se escriben en la request (para que
 * la app las vea en esta misma petición) y se devuelven para la respuesta.
 */
export async function refreshSession(request: NextRequest): Promise<SessionRefresh> {
  // Sin cookie de sesión no hay nada que refrescar: evita una llamada de red por petición anónima.
  if (!request.cookies.getAll().some((c) => c.name.startsWith('sb-') && c.name.includes('-auth-token'))) {
    return { userId: null, apply: (response) => response }
  }
  const pending: { name: string; value: string; options: CookieOptions }[] = []
  const headers: Record<string, string> = {}
  const url = process.env.SUPABASE_URL
  const key = process.env.SUPABASE_ANON_KEY
  if (!url || !key) throw new Error('Variables de entorno faltantes o inválidas: SUPABASE_URL, SUPABASE_ANON_KEY')

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list, cacheHeaders) => {
        for (const { name, value } of list) request.cookies.set(name, value)
        pending.push(...list)
        Object.assign(headers, cacheHeaders)
      },
    },
  })

  // No usar getSession() aquí: getUser() valida el JWT con Supabase Auth.
  const { data, error } = await supabase.auth.getUser()
  const userId = error ? null : (data.user?.id ?? null)

  return {
    userId,
    apply: (response) => {
      for (const { name, value, options } of pending) response.cookies.set(name, value, options)
      for (const [k, v] of Object.entries(headers)) response.headers.set(k, v)
      return response
    },
  }
}
