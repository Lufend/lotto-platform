'use server'

import { headers } from 'next/headers'
import { refresh } from 'next/cache'
import { z } from 'zod'
import { requireMember } from '@/lib/admin/session'
import { createServiceClient } from '@/lib/supabase/service'
import { MESSAGES, logApiError } from '@/lib/api/errors'
import { issuesByKey } from '@/lib/admin/schemas'
import { requestHost } from '@/lib/tenant'
import {
  INVITE_EXISTING_USER,
  INVITE_SEND_FAILED,
  inviteRedirectUrl,
  inviteSchema,
  type ListActionResult,
} from '@/lib/admin/config-lists'

/*
 * Usuarios del panel. Todo con service role (Auth admin API y `members`), siempre DESPUÉS de
 * `requireMember(['admin','superadmin'])` y con el tenant del miembro (nunca del cliente).
 * Solo se tocan filas `members` de este cliente con rol admin/seller; jamás el usuario de Auth.
 */

type Service = ReturnType<typeof createServiceClient>

const ALREADY_MEMBER = 'Ese correo ya tiene acceso a este panel.'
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

/**
 * Invita por correo (rol Administrador o Vendedor + su vendedor). Si el correo ya existe en Auth no se
 * reenvía nada: solo se agrega la membresía. Si no, `inviteUserByEmail` con `redirectTo` al
 * `/admin/aceptar` del host de la request y después la fila `members`; si esta falla, se borra el
 * usuario recién invitado. Error al enviar (límite de correos de Supabase, etc.) → sin membresía.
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

  const { data: existingId, error: lookupErr } = await db.rpc('auth_user_id_by_email', { p_email: email })
  if (lookupErr) {
    logApiError('admin_invite:lookup', lookupErr)
    return { ok: false, error: MESSAGES.internal }
  }

  const row = { tenant_id: member.tenantId, role, seller_id }
  if (typeof existingId === 'string') {
    const { data: inserted, error } = await db.from('members').insert({ ...row, user_id: existingId }).select('id').single()
    if (error) {
      if (error.code === '23505') return { ok: false, error: ALREADY_MEMBER }
      logApiError('admin_invite:member', error)
      return { ok: false, error: MESSAGES.internal }
    }
    await audit(db, member.tenantId, member.userId, 'add_member', inserted.id, role)
    refresh()
    return { ok: true, message: INVITE_EXISTING_USER }
  }

  const h = await headers()
  const redirectTo = inviteRedirectUrl(requestHost(h.get('host') ?? '', h.get('x-forwarded-host')))
  if (!redirectTo) return { ok: false, error: MESSAGES.internal }
  const { data: invited, error: inviteErr } = await db.auth.admin.inviteUserByEmail(email, { redirectTo })
  if (inviteErr || !invited?.user) {
    if (inviteErr?.code === 'email_address_invalid' || inviteErr?.code === 'validation_failed') {
      return { ok: false, error: 'Revisa los campos marcados.', fieldErrors: { email: 'Correo no válido.' } }
    }
    if (!inviteErr || !isRateLimit(inviteErr)) logApiError('admin_invite:send', inviteErr ?? new Error('sin usuario'))
    return { ok: false, error: INVITE_SEND_FAILED }
  }

  const { data: inserted, error: memberErr } = await db.from('members').insert({ ...row, user_id: invited.user.id }).select('id').single()
  if (memberErr) {
    logApiError('admin_invite:member', memberErr)
    const { error: delErr } = await db.auth.admin.deleteUser(invited.user.id)
    if (delErr) logApiError('admin_invite:rollback', delErr)
    return { ok: false, error: MESSAGES.internal }
  }
  await audit(db, member.tenantId, member.userId, 'invite_member', inserted.id, role)
  refresh()
  return { ok: true, message: `Invitación enviada a ${email}.` }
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
