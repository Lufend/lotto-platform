import 'server-only'
import type { createServiceClient } from '@/lib/supabase/service'
import { logApiError } from '@/lib/api/errors'
import { memberStatus } from '@/lib/admin/config-lists'
import type { ExistingUser, SendResult } from '@/lib/admin/invite-flow'

/*
 * Cuentas de Auth para las invitaciones (service role). Lo usan las invitaciones del panel
 * (`lib/admin/actions/users.ts`) y el alta de clientes de la plataforma (`lib/super/actions/tenants.ts`),
 * siempre DESPUÉS de verificar el acceso de quien invita.
 */

type Service = ReturnType<typeof createServiceClient>

function isRateLimit(err: { status?: number; code?: string }): boolean {
  return err.status === 429 || err.code === 'over_email_send_rate_limit' || err.code === 'over_request_rate_limit'
}

/** Estado de una cuenta de Auth: activa (confirmó o entró) y si tiene membresía superadmin. */
export async function accountInfo(db: Service, userId: string): Promise<(ExistingUser & { email: string }) | null> {
  const [{ data: u, error }, { data: sa, error: saErr }] = await Promise.all([
    db.auth.admin.getUserById(userId),
    db.from('members').select('id').eq('user_id', userId).is('tenant_id', null).limit(1),
  ])
  if (error || !u?.user || saErr) throw error ?? saErr ?? new Error('sin usuario')
  return { id: userId, email: u.user.email ?? '', active: memberStatus(u.user) === 'active', superadmin: (sa ?? []).length > 0 }
}

/** Cuenta existente por correo (`auth_user_id_by_email`, service role) o null. */
export async function lookupAccount(db: Service, email: string): Promise<(ExistingUser & { email: string }) | null> {
  const { data: id, error } = await db.rpc('auth_user_id_by_email', { p_email: email })
  if (error) throw error
  return typeof id === 'string' ? accountInfo(db, id) : null
}

/** `inviteUserByEmail` con `redirectTo` (el `/admin/aceptar` del cliente). GoTrue reenvía a no confirmados. */
export async function sendInviteTo(db: Service, email: string, redirectTo: string | null, logName: string): Promise<SendResult> {
  if (!redirectTo) return { ok: false, reason: 'send_failed' }
  const { data, error } = await db.auth.admin.inviteUserByEmail(email, { redirectTo })
  if (error || !data?.user) {
    if (error?.code === 'email_address_invalid' || error?.code === 'validation_failed') return { ok: false, reason: 'invalid_email' }
    if (!error || !isRateLimit(error)) logApiError(logName, error ?? new Error('sin usuario'))
    return { ok: false, reason: 'send_failed' }
  }
  return { ok: true, userId: data.user.id }
}
