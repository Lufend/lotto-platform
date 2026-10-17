'use server'

import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { after } from 'next/server'
import { createServerSupabase } from '@/lib/supabase/server'
import { checkSuperadmin } from '@/lib/super/session'
import { SUPER_ACCEPT, SUPER_HOME, SUPER_LOGIN, safeSuperNext } from '@/lib/super/paths'
import { logApiError } from '@/lib/api/errors'
import { requestHost } from '@/lib/tenant'
import { clientIpFromHeaders } from '@/lib/request'
import { inviteRedirectUrl } from '@/lib/admin/config-lists'
import { recoveryEmailSchema } from '@/lib/admin/recovery'
import { sendRecovery } from '@/lib/admin/recovery-send'
import { confirmAcceptLink, saveNewPassword, type PasswordState } from '@/lib/admin/accept-server'
import { acceptLinkFromForm } from '@/lib/admin/accept'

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

/**
 * Define la contraseña del superadmin tras abrir el enlace de recuperación (`/super/aceptar`): cookie
 * `invite_verified` del mismo usuario en `/super` y membresía superadmin.
 */
export async function superSetPassword(_prev: PasswordState, formData: FormData): Promise<PasswordState> {
  const res = await saveNewPassword(
    formData,
    '/super',
    async (supabase) => ((await checkSuperadmin(supabase)) ? null : 'Tu cuenta no tiene acceso a la plataforma.'),
    'super/set-password',
  )
  if (res) return res
  redirect(SUPER_HOME)
}

/** "Continuar" del enlace de recuperación del superadmin (POST): `verifyOtp`, cookie en `/super` y `/super/aceptar`. */
export async function superContinueAcceptLink(formData: FormData): Promise<void> {
  const ok = await confirmAcceptLink(acceptLinkFromForm(formData), '/super', 'super/aceptar')
  redirect(ok ? SUPER_ACCEPT : `${SUPER_ACCEPT}?e=enlace`)
}

export type SuperRecoverState = { sent?: boolean; error?: string; email?: string }

/** "¿Olvidaste tu contraseña?" de la plataforma: respuesta siempre neutra; solo se envía a superadmins. */
export async function superRequestRecovery(_prev: SuperRecoverState, formData: FormData): Promise<SuperRecoverState> {
  const raw = String(formData.get('email') ?? '')
  const parsed = recoveryEmailSchema.safeParse(raw)
  if (!parsed.success) return { error: 'Escribe un correo válido.', email: raw.trim() }
  const h = await headers()
  const redirectTo = inviteRedirectUrl(requestHost(h.get('host') ?? '', h.get('x-forwarded-host')), SUPER_ACCEPT)
  const ip = clientIpFromHeaders(h)
  // Después de responder: el tiempo de respuesta no delata si la cuenta existe.
  after(() => sendRecovery(parsed.data, ip, redirectTo, { kind: 'platform' }))
  return { sent: true }
}
