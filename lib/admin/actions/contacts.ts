'use server'

import { refresh } from 'next/cache'
import { requireMember } from '@/lib/admin/session'
import { createServerSupabase } from '@/lib/supabase/server'
import { MESSAGES, logApiError, rpcFieldError } from '@/lib/api/errors'
import { invalidateTenantPublicData } from '@/lib/admin/cache'

/**
 * Participantes (solo admin/superadmin; el vendedor va a /admin/denegado). El contacto se busca en el
 * tenant del miembro antes de llamar a la RPC; el tenant nunca sale del input.
 */

export type ContactResult = { ok: true } | { ok: false; error: string; field?: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const FIELD_MESSAGE: Record<string, string> = {
  name: 'Escribe el nombre (máx 100 caracteres).',
  last_name: 'El apellido admite máx 100 caracteres.',
  state: 'El estado admite máx 60 caracteres.',
}

async function ownContact(contactId: unknown): Promise<{ id: string } | null> {
  const member = await requireMember(['admin', 'superadmin'])
  if (typeof contactId !== 'string' || !UUID.test(contactId)) return null
  const supabase = await createServerSupabase()
  const { data, error } = await supabase
    .from('contacts')
    .select('id')
    .eq('id', contactId)
    .eq('tenant_id', member.tenantId)
    .maybeSingle()
  if (error) {
    logApiError('admin_contact_read', error)
    return null
  }
  return data ? { id: data.id as string } : null
}

export async function updateContact(
  contactId: string,
  input: { name: string; lastName: string; state: string },
): Promise<ContactResult> {
  const member = await requireMember(['admin', 'superadmin'])
  const contact = await ownContact(contactId)
  if (!contact) return { ok: false, error: 'No encontramos al participante.' }
  const supabase = await createServerSupabase()
  const { error } = await supabase.rpc('admin_update_contact', {
    p_contact_id: contact.id,
    p_name: String(input?.name ?? ''),
    p_last_name: String(input?.lastName ?? ''),
    p_state: String(input?.state ?? ''),
  })
  if (error) {
    const { code, field } = rpcFieldError(error)
    if (code === 'internal') logApiError('admin_update_contact', error)
    if (code === 'not_found') return { ok: false, error: 'No encontramos al participante.' }
    if (code === 'invalid_input' && field && FIELD_MESSAGE[field]) {
      return { ok: false, error: FIELD_MESSAGE[field], field: field === 'last_name' ? 'lastName' : field }
    }
    return { ok: false, error: MESSAGES[code] }
  }
  invalidateTenantPublicData(member.tenantId)
  refresh()
  return { ok: true }
}

export async function setContactBlocked(contactId: string, blocked: boolean): Promise<ContactResult> {
  const member = await requireMember(['admin', 'superadmin'])
  if (typeof blocked !== 'boolean') return { ok: false, error: MESSAGES.invalid_input }
  const contact = await ownContact(contactId)
  if (!contact) return { ok: false, error: 'No encontramos al participante.' }
  const supabase = await createServerSupabase()
  const { error } = await supabase.rpc('admin_set_contact_blocked', { p_contact_id: contact.id, p_blocked: blocked })
  if (error) {
    const { code } = rpcFieldError(error)
    if (code === 'internal') logApiError('admin_set_contact_blocked', error)
    return { ok: false, error: code === 'not_found' ? 'No encontramos al participante.' : MESSAGES[code] }
  }
  invalidateTenantPublicData(member.tenantId)
  refresh()
  return { ok: true }
}
