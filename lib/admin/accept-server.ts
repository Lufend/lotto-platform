import 'server-only'
import { cookies } from 'next/headers'
import { createServerSupabase } from '@/lib/supabase/server'
import { logApiError } from '@/lib/api/errors'
import { INVITE_COOKIE, inviteCookieOptions, parseAcceptLink } from '@/lib/admin/accept'

type SessionClient = Awaited<ReturnType<typeof createServerSupabase>>
type CookiePath = '/admin' | '/super'

/**
 * Canjea `token_hash` + `type` (invitación o recuperación) con `verifyOtp` en el servidor: deja la sesión en
 * cookies y la cookie `invite_verified` (15 min, id del usuario) en `path`. true si funcionó. Solo desde el
 * POST de "Continuar" (Server Action): el GET del enlace nunca lo consume.
 */
export async function confirmAcceptLink(params: URLSearchParams, path: CookiePath, logName: string): Promise<boolean> {
  const link = parseAcceptLink(params)
  if (!link) return false
  const supabase = await createServerSupabase()
  const { data, error } = await supabase.auth.verifyOtp({ type: link.type, token_hash: link.tokenHash })
  if (error) logApiError(logName, error)
  if (error || !data.user) return false
  ;(await cookies()).set(INVITE_COOKIE, data.user.id, inviteCookieOptions(process.env.NODE_ENV === 'production', path))
  return true
}

export type PasswordState = { error?: string }

const MIN_PASSWORD = 10
export const EXPIRED_LINK = 'El enlace caducó o ya se usó. Solicita uno nuevo.'

/**
 * Guarda la contraseña nueva tras abrir el enlace. Exige la sesión creada por el enlace, la cookie
 * `invite_verified` de ese mismo usuario (enlace verificado hace ≤ 15 min, en `path`) y que `allowed` acepte
 * al usuario (miembro del cliente o superadmin). La cookie se borra al guardar. null = guardada.
 */
export async function saveNewPassword(
  formData: FormData,
  path: CookiePath,
  allowed: (supabase: SessionClient, userId: string) => Promise<string | null>,
  logName: string,
): Promise<PasswordState | null> {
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
  const denied = await allowed(supabase, userData.user.id)
  if (denied) return { error: denied }

  const { error } = await supabase.auth.updateUser({ password })
  if (error) {
    if (error.code === 'same_password') return { error: 'Usa una contraseña distinta a la anterior' }
    if (error.code === 'weak_password') return { error: 'La contraseña es muy débil; usa una más larga o variada' }
    logApiError(logName, error)
    return { error: 'No se pudo guardar la contraseña. Inténtalo de nuevo.' }
  }
  jar.delete({ name: INVITE_COOKIE, path })
  return null
}
