'use server'

import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { after } from 'next/server'
import { getTenant, requestHost } from '@/lib/tenant'
import { clientIpFromHeaders } from '@/lib/request'
import { inviteRedirectUrl } from '@/lib/admin/config-lists'
import { recoveryEmailSchema } from '@/lib/admin/recovery'
import { sendRecovery } from '@/lib/admin/recovery-send'
import { confirmAcceptLink, saveNewPassword } from '@/lib/admin/accept-server'
import { acceptLinkFromForm } from '@/lib/admin/accept'
import { createServerSupabase } from '@/lib/supabase/server'
import { fetchMembership } from '@/lib/admin/session'
import { ADMIN_ACCEPT, ADMIN_HOME, ADMIN_LOGIN, safeNext } from '@/lib/admin/paths'
import { logApiError } from '@/lib/api/errors'

export type FormState = { error?: string; email?: string }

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

/**
 * Define la contraseña tras abrir el enlace de invitación o de recuperación (`saveNewPassword`): exige la
 * cookie `invite_verified` del mismo usuario y membresía en este cliente (o superadmin).
 */
export async function setPassword(_prev: FormState, formData: FormData): Promise<FormState> {
  const res = await saveNewPassword(
    formData,
    '/admin',
    async (supabase, userId) => {
      const tenant = await getTenant()
      return (await fetchMembership(supabase, userId, tenant.id)) ? null : 'Tu cuenta no tiene acceso a este panel.'
    },
    'admin/set-password',
  )
  if (res) return res
  redirect(ADMIN_HOME)
}

/**
 * "Continuar" del enlace de invitación o recuperación (POST): `verifyOtp` en el servidor, cookie
 * `invite_verified` (15 min) en `/admin` y vuelta a `/admin/aceptar` para definir la contraseña.
 */
export async function continueAcceptLink(formData: FormData): Promise<void> {
  const ok = await confirmAcceptLink(acceptLinkFromForm(formData), '/admin', 'admin/aceptar')
  redirect(ok ? ADMIN_ACCEPT : `${ADMIN_ACCEPT}?e=enlace`)
}

export type RecoverState = { sent?: boolean; error?: string; email?: string }

/**
 * "¿Olvidaste tu contraseña?" del panel: con un correo con formato válido responde siempre `RECOVERY_SENT`
 * (exista o no la cuenta, tenga o no acceso, con o sin límite alcanzado). `sendRecovery` decide si se envía.
 */
export async function requestRecovery(_prev: RecoverState, formData: FormData): Promise<RecoverState> {
  const raw = String(formData.get('email') ?? '')
  const parsed = recoveryEmailSchema.safeParse(raw)
  if (!parsed.success) return { error: 'Escribe un correo válido.', email: raw.trim() }
  const [tenant, h] = await Promise.all([getTenant(), headers()])
  const redirectTo = inviteRedirectUrl(requestHost(h.get('host') ?? '', h.get('x-forwarded-host')))
  // Después de responder: el tiempo de respuesta no delata si la cuenta existe o tiene acceso.
  const ip = clientIpFromHeaders(h)
  after(() => sendRecovery(parsed.data, ip, redirectTo, { kind: 'tenant', tenantId: tenant.id }))
  return { sent: true }
}
