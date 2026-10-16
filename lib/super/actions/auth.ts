'use server'

import { redirect } from 'next/navigation'
import { createServerSupabase } from '@/lib/supabase/server'
import { checkSuperadmin } from '@/lib/super/session'
import { SUPER_HOME, SUPER_LOGIN, safeSuperNext } from '@/lib/super/paths'
import { logApiError } from '@/lib/api/errors'

export type SuperFormState = { error?: string; email?: string }

/**
 * Inicio de sesión de la plataforma (`/super/login`). Igual que el del panel: nunca muestra el texto
 * de Supabase y, si la cuenta no es superadmin, cierra la sesión y avisa "sin acceso".
 */
export async function superLogin(_prev: SuperFormState, formData: FormData): Promise<SuperFormState> {
  const email = String(formData.get('email') ?? '').trim().toLowerCase()
  const password = String(formData.get('password') ?? '')
  const next = safeSuperNext(String(formData.get('next') ?? ''))
  if (!email || !password) return { error: 'Ingresa tu correo y contraseña', email }

  const supabase = await createServerSupabase()
  const { data, error } = await supabase.auth.signInWithPassword({ email, password })
  if (error || !data.user) {
    if (error?.status === 429) return { error: 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.', email }
    if (error && (error.status ?? 0) >= 500) {
      logApiError('super/login', error)
      return { error: 'No se pudo iniciar sesión. Inténtalo de nuevo.', email }
    }
    return { error: 'Correo o contraseña incorrectos', email }
  }

  let allowed: boolean
  try {
    allowed = await checkSuperadmin(supabase)
  } catch (err) {
    logApiError('super/login:check', err)
    await supabase.auth.signOut({ scope: 'local' })
    return { error: 'No se pudo iniciar sesión. Inténtalo de nuevo.', email }
  }
  if (!allowed) {
    await supabase.auth.signOut({ scope: 'local' })
    redirect(`${SUPER_LOGIN}?e=sin-acceso`)
  }
  redirect(next ?? SUPER_HOME)
}

/** Cerrar sesión de la plataforma (solo este dispositivo). */
export async function superLogout(): Promise<void> {
  const supabase = await createServerSupabase()
  await supabase.auth.signOut({ scope: 'local' })
  redirect(SUPER_LOGIN)
}
