'use server'

import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { getTenant } from '@/lib/tenant'
import { createServerSupabase } from '@/lib/supabase/server'
import { fetchMembership } from '@/lib/admin/session'
import { ADMIN_HOME, ADMIN_LOGIN, safeNext } from '@/lib/admin/paths'
import { logApiError } from '@/lib/api/errors'
import { INVITE_COOKIE, inviteCookieOptions, isFreshLinkAuth } from '@/lib/admin/accept'

export type FormState = { error?: string; email?: string }

const MIN_PASSWORD = 10

/** Inicio de sesión del panel. Nunca muestra el texto de error de Supabase. */
export async function login(_prev: FormState, formData: FormData): Promise<FormState> {
  const email = String(formData.get('email') ?? '').trim().toLowerCase()
  const password = String(formData.get('password') ?? '')
  const next = safeNext(String(formData.get('next') ?? ''))
  if (!email || !password) return { error: 'Ingresa tu correo y contraseña', email }

  const supabase = await createServerSupabase()
  const { data, error } = await supabase.auth.signInWithPassword({ email, password })
  if (error || !data.user) {
    if (error?.status === 429) return { error: 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.', email }
    if (error && (error.status ?? 0) >= 500) {
      logApiError('admin/login', error)
      return { error: 'No se pudo iniciar sesión. Inténtalo de nuevo.', email }
    }
    return { error: 'Correo o contraseña incorrectos', email }
  }

  // Sin acceso a este cliente: no se deja la sesión abierta.
  const tenant = await getTenant()
  const membership = await fetchMembership(supabase, data.user.id, tenant.id)
  if (!membership) {
    await supabase.auth.signOut({ scope: 'local' })
    redirect(`${ADMIN_LOGIN}?e=sin-acceso`)
  }
  redirect(next ?? ADMIN_HOME)
}

/** Cerrar sesión (solo este dispositivo). */
export async function logout(): Promise<void> {
  const supabase = await createServerSupabase()
  await supabase.auth.signOut({ scope: 'local' })
  redirect(ADMIN_LOGIN)
}

const EXPIRED_LINK = 'El enlace caducó o ya se usó. Pide una nueva invitación.'

/**
 * Flujo implícito (`#access_token`): el navegador ya canjeó el enlace y guardó la sesión. Si el JWT
 * prueba un enlace de correo verificado hace ≤ 15 min (`amr`), deja la cookie `invite_verified`.
 */
export async function markLinkVerified(): Promise<boolean> {
  const supabase = await createServerSupabase()
  const { data, error } = await supabase.auth.getClaims()
  const claims = data?.claims as { sub?: string; amr?: unknown } | undefined
  if (error || !claims?.sub || !isFreshLinkAuth(claims.amr, Math.floor(Date.now() / 1000))) return false
  ;(await cookies()).set(INVITE_COOKIE, claims.sub, inviteCookieOptions(process.env.NODE_ENV === 'production'))
  return true
}

/**
 * Define la contraseña tras aceptar la invitación. Exige la sesión creada por el enlace, la cookie
 * `invite_verified` de ese mismo usuario (enlace verificado hace ≤ 15 min) y membresía en este cliente
 * (o superadmin). La cookie se borra al guardar.
 */
export async function setPassword(_prev: FormState, formData: FormData): Promise<FormState> {
  const password = String(formData.get('password') ?? '')
  const confirm = String(formData.get('confirm') ?? '')
  if (password.length < MIN_PASSWORD) return { error: `La contraseña debe tener al menos ${MIN_PASSWORD} caracteres` }
  if (password.length > 72) return { error: 'La contraseña debe tener como máximo 72 caracteres' }
  if (password !== confirm) return { error: 'Las contraseñas no coinciden' }

  const supabase = await createServerSupabase()
  const { data: userData, error: userError } = await supabase.auth.getUser()
  if (userError || !userData.user) return { error: EXPIRED_LINK }
  const jar = await cookies()
  if (jar.get(INVITE_COOKIE)?.value !== userData.user.id) return { error: EXPIRED_LINK }
  const tenant = await getTenant()
  if (!(await fetchMembership(supabase, userData.user.id, tenant.id))) {
    return { error: 'Tu cuenta no tiene acceso a este panel.' }
  }

  const { error } = await supabase.auth.updateUser({ password })
  if (error) {
    if (error.code === 'same_password') return { error: 'Usa una contraseña distinta a la anterior' }
    if (error.code === 'weak_password') return { error: 'La contraseña es muy débil; usa una más larga o variada' }
    logApiError('admin/set-password', error)
    return { error: 'No se pudo guardar la contraseña. Inténtalo de nuevo.' }
  }
  jar.delete({ name: INVITE_COOKIE, path: '/admin' })
  redirect(ADMIN_HOME)
}
