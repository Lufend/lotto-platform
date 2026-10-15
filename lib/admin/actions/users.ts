'use server'

import { headers } from 'next/headers'
import { refresh } from 'next/cache'
import { z } from 'zod'
import { requireMember } from '@/lib/admin/session'
import { createServiceClient } from '@/lib/supabase/service'
import { MESSAGES, logApiError } from '@/lib/api/errors'
import { issuesByKey } from '@/lib/admin/schemas'
import { requestHost } from '@/lib/tenant'
import { inviteRedirectUrl, inviteSchema, memberStatus, type ListActionResult } from '@/lib/admin/config-lists'
import { decideInvite, decideResend, inviteOutcomeResult, type ExistingUser, type SendResult } from '@/lib/admin/invite-flow'

/*
 * Usuarios del panel. Todo con service role (Auth admin API y `members`), siempre DESPUÉS de
 * `requireMember(['admin','superadmin'])` y con el tenant del miembro (nunca del cliente).
 * Solo se tocan filas `members` de este cliente con rol admin/seller; jamás el usuario de Auth.
 */

type Service = ReturnType<typeof createServiceClient>

const GONE = 'Ya no existe; recarga la página.'

/** Auditoría (sin correos ni PII): solo ids y rol. Falla → se registra, no rompe la acción. */
async function audit(db: Service, tenantId: string, actor: string, action: string, memberId: string, role: string) {
  const { error } = await db
    .from('audit_log')
    .insert({ tenant_id: tenantId, user_id: actor, action, entity: 'member', entity_id: memberId, data: { role } })
  if (error) logApiError(`audit:${action}`, error)
}

function isRateLimit(err: { status?: number; code?: string }): boolean {
  return err.status === 429 || err.code === 'over_email_send_rate_limit' || err.code === 'over_request_rate_limit'
}

/** Estado de una cuenta de Auth: activa (confirmó o entró) y si tiene membresía superadmin. */
async function accountInfo(db: Service, userId: string): Promise<(ExistingUser & { email: string }) | null> {
  const [{ data: u, error }, { data: sa, error: saErr }] = await Promise.all([
    db.auth.admin.getUserById(userId),
    db.from('members').select('id').eq('user_id', userId).is('tenant_id', null).limit(1),
  ])
  if (error || !u?.user || saErr) throw error ?? saErr ?? new Error('sin usuario')
  return { id: userId, email: u.user.email ?? '', active: memberStatus(u.user) === 'active', superadmin: (sa ?? []).length > 0 }
}

/** `inviteUserByEmail` con `redirectTo` al `/admin/aceptar` del host de la request. GoTrue reenvía a no confirmados. */
async function sendInvite(db: Service, email: string): Promise<SendResult> {
  const h = await headers()
  const redirectTo = inviteRedirectUrl(requestHost(h.get('host') ?? '', h.get('x-forwarded-host')))
  if (!redirectTo) return { ok: false, reason: 'send_failed' }
  const { data, error } = await db.auth.admin.inviteUserByEmail(email, { redirectTo })
  if (error || !data?.user) {
    if (error?.code === 'email_address_invalid' || error?.code === 'validation_failed') return { ok: false, reason: 'invalid_email' }
    if (!error || !isRateLimit(error)) logApiError('admin_invite:send', error ?? new Error('sin usuario'))
    return { ok: false, reason: 'send_failed' }
  }
  return { ok: true, userId: data.user.id }
}

/**
 * Invita por correo (rol Administrador o Vendedor + su vendedor). Ver `decideInvite`: cuenta activa →
 * solo membresía; cuenta pendiente → se reenvía la invitación; correo nuevo → invitación + membresía;
 * membresía superadmin → se rechaza. Error al enviar (límite de correos de Supabase, etc.) → sin membresía.
 */
export async function inviteUser(input: unknown): Promise<ListActionResult> {
  const member = await requireMember(['admin', 'superadmin'])
  const parsed = inviteSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: 'Revisa los campos marcados.', fieldErrors: issuesByKey(parsed.error) }
  const { email, role, seller_id } = parsed.data
  const db = createServiceClient()

  if (seller_id) {
    const { data: seller, error } = await db.from('sellers').select('id').eq('id', seller_id).eq('tenant_id', member.tenantId).maybeSingle()
    if (error) {
      logApiError('admin_invite:seller', error)
      return { ok: false, error: MESSAGES.internal }
    }
    if (!seller) return { ok: false, error: 'Revisa los campos marcados.', fieldErrors: { seller_id: 'Elige un vendedor de la lista.' } }
  }

  const inserted: { id: string | null } = { id: null }
  try {
    const { outcome } = await decideInvite(email, {
      lookup: async (e) => {
        const { data: id, error } = await db.rpc('auth_user_id_by_email', { p_email: e })
        if (error) throw error
        return typeof id === 'string' ? accountInfo(db, id) : null
      },
      send: (e) => sendInvite(db, e),
      insertMember: async (userId) => {
        const { data, error } = await db
          .from('members')
          .insert({ tenant_id: member.tenantId, role, seller_id, user_id: userId })
          .select('id')
          .single()
        if (error) {
          if (error.code === '23505') return 'duplicate'
          logApiError('admin_invite:member', error)
          return 'error'
        }
        inserted.id = data.id
        return 'ok'
      },
      deleteUser: async (userId) => {
        const { error } = await db.auth.admin.deleteUser(userId)
        if (error) logApiError('admin_invite:rollback', error)
      },
    })
    if (inserted.id) await audit(db, member.tenantId, member.userId, outcome === 'added_existing' ? 'add_member' : 'invite_member', inserted.id, role)
    const res = inviteOutcomeResult(outcome, email)
    if (res.ok) refresh()
    return res
  } catch (err) {
    logApiError('admin_invite', err)
    return { ok: false, error: MESSAGES.internal }
  }
}

/** Reenvía la invitación a un miembro de este cliente cuya cuenta sigue pendiente. */
export async function resendInvite(memberId: unknown): Promise<ListActionResult> {
  const member = await requireMember(['admin', 'superadmin'])
  const id = z.uuid().safeParse(memberId)
  if (!id.success) return { ok: false, error: MESSAGES.invalid_input }
  const db = createServiceClient()
  const { data: target, error } = await db
    .from('members')
    .select('id, user_id, role')
    .eq('id', id.data)
    .eq('tenant_id', member.tenantId)
    .in('role', ['admin', 'seller'])
    .maybeSingle()
  if (error) {
    logApiError('admin_resend_invite:read', error)
    return { ok: false, error: MESSAGES.internal }
  }
  if (!target) return { ok: false, error: GONE }
  try {
    const user = await accountInfo(db, target.user_id)
    if (!user?.email) return { ok: false, error: MESSAGES.internal }
    const { outcome } = await decideResend(user, (e) => sendInvite(db, e))
    if (outcome === 'resent') await audit(db, member.tenantId, member.userId, 'resend_invite', target.id, target.role)
    const res = inviteOutcomeResult(outcome, user.email)
    // El error de correo no tiene campo en la fila: se muestra como texto general.
    if (!res.ok) return { ok: false, error: res.fieldErrors?.email ?? res.error }
    refresh()
    return res
  } catch (err) {
    logApiError('admin_resend_invite', err)
    return { ok: false, error: MESSAGES.internal }
  }
}

/**
 * Quita el acceso: borra la fila `members` (el usuario de Auth se conserva). No se puede quitar a sí
 * mismo ni al último administrador del cliente; los superadmins no se tocan aquí.
 */
export async function removeAccess(memberId: unknown): Promise<ListActionResult> {
  const member = await requireMember(['admin', 'superadmin'])
  const id = z.uuid().safeParse(memberId)
  if (!id.success) return { ok: false, error: MESSAGES.invalid_input }
  const db = createServiceClient()

  const { data: target, error } = await db
    .from('members')
    .select('id, user_id, role')
    .eq('id', id.data)
    .eq('tenant_id', member.tenantId)
    .in('role', ['admin', 'seller'])
    .maybeSingle()
  if (error) {
    logApiError('admin_remove_member:read', error)
    return { ok: false, error: MESSAGES.internal }
  }
  if (!target) return { ok: false, error: GONE }
  if (target.user_id === member.userId) return { ok: false, error: 'No puedes quitarte el acceso a ti mismo.' }
  if (target.role === 'admin') {
    const { count, error: countErr } = await db
      .from('members')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', member.tenantId)
      .eq('role', 'admin')
    if (countErr) {
      logApiError('admin_remove_member:count', countErr)
      return { ok: false, error: MESSAGES.internal }
    }
    if ((count ?? 0) <= 1) return { ok: false, error: 'Debe quedar al menos un administrador.' }
  }

  const { error: delErr } = await db.from('members').delete().eq('id', target.id).eq('tenant_id', member.tenantId)
  if (delErr) {
    logApiError('admin_remove_member:delete', delErr)
    return { ok: false, error: MESSAGES.internal }
  }
  await audit(db, member.tenantId, member.userId, 'remove_member', target.id, target.role)
  refresh()
  return { ok: true }
}
