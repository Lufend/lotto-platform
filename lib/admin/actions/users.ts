'use server'

import { headers } from 'next/headers'
import { refresh } from 'next/cache'
import { z } from 'zod'
import { requireMember } from '@/lib/admin/session'
import { suspendedWriteError } from '@/lib/admin/suspension'
import { createServiceClient } from '@/lib/supabase/service'
import { createServerSupabase } from '@/lib/supabase/server'
import { MESSAGES, logApiError, rpcFieldError } from '@/lib/api/errors'
import { issuesByKey } from '@/lib/admin/schemas'
import { requestHost } from '@/lib/tenant'
import { inviteRedirectUrl, inviteSchema, type ListActionResult } from '@/lib/admin/config-lists'
import { decideInvite, decideResend, inviteOutcomeResult, type SendResult } from '@/lib/admin/invite-flow'
import { accountInfo, lookupAccount, sendInviteTo } from '@/lib/admin/invite-accounts'

/*
 * Usuarios del panel. Service role (Auth admin API y `members`) siempre DESPUÉS de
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

/** Invitación con `redirectTo` al `/admin/aceptar` del host de la request. */
async function sendInvite(db: Service, email: string): Promise<SendResult> {
  const h = await headers()
  const redirectTo = inviteRedirectUrl(requestHost(h.get('host') ?? '', h.get('x-forwarded-host')))
  return sendInviteTo(db, email, redirectTo, 'admin_invite:send')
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
  const suspended = await suspendedWriteError(member)
  if (suspended) return { ok: false, error: suspended }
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
      lookup: (e) => lookupAccount(db, e),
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
  const suspended = await suspendedWriteError(member)
  if (suspended) return { ok: false, error: suspended }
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
 * Quita el acceso con `admin_remove_member` (sesión del usuario; atómica: bloquea los admins del cliente y
 * rechaza quitarse a sí mismo o al último administrador). Solo filas admin/seller de este cliente; los
 * superadmins y el usuario de Auth no se tocan. La RPC escribe la auditoría.
 */
export async function removeAccess(memberId: unknown): Promise<ListActionResult> {
  const member = await requireMember(['admin', 'superadmin'])
  const id = z.uuid().safeParse(memberId)
  if (!id.success) return { ok: false, error: MESSAGES.invalid_input }

  // Pertenencia al cliente actual (la RPC deriva el tenant de la fila; esto evita tocar otro cliente
  // cuando el usuario es admin en varios).
  const db = createServiceClient()
  const { data: target, error } = await db
    .from('members')
    .select('id')
    .eq('id', id.data)
    .eq('tenant_id', member.tenantId)
    .in('role', ['admin', 'seller'])
    .maybeSingle()
  if (error) {
    logApiError('admin_remove_member:read', error)
    return { ok: false, error: MESSAGES.internal }
  }
  if (!target) return { ok: false, error: GONE }

  const supabase = await createServerSupabase()
  const { error: rpcErr } = await supabase.rpc('admin_remove_member', { p_member_id: target.id })
  if (rpcErr) {
    const { code, field } = rpcFieldError(rpcErr)
    if (code === 'invalid_input' && field === 'self') return { ok: false, error: 'No puedes quitarte el acceso a ti mismo.' }
    if (code === 'invalid_input' && field === 'last_admin') return { ok: false, error: 'Debe quedar al menos un administrador.' }
    if (code === 'not_found') return { ok: false, error: GONE }
    if (code === 'internal') logApiError('admin_remove_member', rpcErr)
    return { ok: false, error: MESSAGES[code] }
  }
  refresh()
  return { ok: true }
}
