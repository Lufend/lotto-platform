import { INVITE_SEND_FAILED, inviteDoneMessage, type ListActionResult } from '@/lib/admin/config-lists'
import { MESSAGES } from '@/lib/domain/messages'

/**
 * Decisión de "Invitar" / "Reenviar invitación" (pura, con dependencias inyectadas para probarla sin Auth).
 * - Correo con membresía superadmin → se rechaza sin crear nada.
 * - Cuenta ACTIVA (confirmó o ya entró) → solo se agrega la membresía (no se envía correo).
 * - Cuenta pendiente (invitada sin confirmar) → se reenvía la invitación (GoTrue reenvía a no confirmados)
 *   y se agrega la membresía si faltaba; si el envío falla, no se crea membresía.
 * - Correo nuevo → invitación + membresía; si la membresía falla se borra el usuario recién creado.
 * El texto de éxito es el mismo para correo nuevo, cuenta existente y cuenta pendiente (`inviteOutcomeResult`):
 * no revela si el correo ya tenía cuenta en la plataforma. Un superadmin no se agrega: se avisa que ese correo no
 * se puede agregar (no se finge un alta que la lista no muestra).
 */

export type ExistingUser = { id: string; active: boolean; superadmin: boolean }
export type SendResult = { ok: true; userId: string } | { ok: false; reason: 'invalid_email' | 'send_failed' }
export type InsertResult = 'ok' | 'duplicate' | 'error'

export type InviteDeps = {
  lookup: (email: string) => Promise<ExistingUser | null>
  send: (email: string) => Promise<SendResult>
  insertMember: (userId: string) => Promise<InsertResult>
  deleteUser: (userId: string) => Promise<void>
}

export type InviteOutcome =
  | 'refused_superadmin'
  | 'already_member'
  | 'added_existing'
  | 'invited'
  | 'resent'
  | 'invalid_email'
  | 'send_failed'
  | 'error'

export const ALREADY_MEMBER = 'Ese correo ya tiene acceso a este panel.'
export const ALREADY_ACTIVE = 'Este usuario ya activó su cuenta; no hace falta reenviar.'
/** Correo de un superadmin de la plataforma: ya entra a todos los paneles; no se agrega como usuario del cliente. */
export const NOT_ADDABLE = 'Ese correo no se puede agregar como usuario de este panel.'

export async function decideInvite(email: string, deps: InviteDeps): Promise<{ outcome: InviteOutcome; userId?: string }> {
  const existing = await deps.lookup(email)
  if (existing?.superadmin) return { outcome: 'refused_superadmin' }

  if (existing?.active) {
    const ins = await deps.insertMember(existing.id)
    if (ins === 'duplicate') return { outcome: 'already_member', userId: existing.id }
    if (ins === 'error') return { outcome: 'error' }
    return { outcome: 'added_existing', userId: existing.id }
  }

  const sent = await deps.send(email)
  if (!sent.ok) return { outcome: sent.reason }
  const userId = existing?.id ?? sent.userId
  const ins = await deps.insertMember(userId)
  if (ins === 'error') {
    if (!existing) await deps.deleteUser(sent.userId)
    return { outcome: 'error' }
  }
  if (existing) return { outcome: ins === 'duplicate' ? 'resent' : 'invited', userId }
  return { outcome: 'invited', userId }
}

/** Reenviar a un miembro ya listado: solo si su cuenta sigue pendiente y no es superadmin. */
export async function decideResend(
  user: ExistingUser & { email: string },
  send: InviteDeps['send'],
): Promise<{ outcome: 'resent' | 'already_active' | 'refused_superadmin' | 'invalid_email' | 'send_failed' }> {
  if (user.superadmin) return { outcome: 'refused_superadmin' }
  if (user.active) return { outcome: 'already_active' }
  const sent = await send(user.email)
  return sent.ok ? { outcome: 'resent' } : { outcome: sent.reason }
}

/**
 * Texto de "Invitar" (panel y plataforma). Éxito neutro igual para correo nuevo, cuenta existente y cuenta
 * pendiente; "ya tiene acceso a este panel" solo habla de este cliente. A un superadmin no se le crea nada: error
 * neutro pero cierto (no dice "tiene acceso" cuando la lista no muestra ninguna fila nueva).
 */
export function inviteOutcomeResult(outcome: InviteOutcome, email: string): ListActionResult {
  switch (outcome) {
    case 'invited':
    case 'resent':
    case 'added_existing':
      return { ok: true, message: inviteDoneMessage(email) }
    case 'refused_superadmin':
      return { ok: false, error: NOT_ADDABLE }
    case 'already_member':
      return { ok: false, error: ALREADY_MEMBER }
    case 'invalid_email':
      return { ok: false, error: 'Revisa los campos marcados.', fieldErrors: { email: 'Correo no válido.' } }
    case 'send_failed':
      return { ok: false, error: INVITE_SEND_FAILED }
    default:
      return { ok: false, error: MESSAGES.internal }
  }
}

/** Texto de "Reenviar invitación" a un miembro ya listado en este cliente (su estado ya se ve en la lista). */
export function resendOutcomeResult(
  outcome: Awaited<ReturnType<typeof decideResend>>['outcome'],
  email: string,
): ListActionResult {
  switch (outcome) {
    case 'resent':
      return { ok: true, message: `Invitación reenviada a ${email}.` }
    case 'already_active':
      return { ok: false, error: ALREADY_ACTIVE }
    case 'refused_superadmin':
      return { ok: false, error: 'Ese correo no se puede reenviar.' }
    case 'invalid_email':
      return { ok: false, error: 'Correo no válido.' }
    case 'send_failed':
      return { ok: false, error: INVITE_SEND_FAILED }
    default:
      return { ok: false, error: MESSAGES.internal }
  }
}
