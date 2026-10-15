'use server'

import { z } from 'zod'
import { requireMember } from '@/lib/admin/session'
import { MESSAGES } from '@/lib/api/errors'
import { issuesByKey } from '@/lib/admin/schemas'
import { ACCOUNT_RPC_FIELD_MESSAGES, accountSchema, reorderSchema, type ListActionResult } from '@/lib/admin/config-lists'
import { runListRpc } from '@/lib/admin/settings-lists'

/** Crea (sin id) o actualiza una cuenta de pago; los campos que no son del tipo se guardan vacíos. */
export async function saveAccount(input: unknown): Promise<ListActionResult> {
  const member = await requireMember(['admin', 'superadmin'])
  const parsed = accountSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: 'Revisa los campos marcados.', fieldErrors: issuesByKey(parsed.error) }
  return runListRpc('admin_upsert_payment_account', { p_tenant_id: member.tenantId, p_account: parsed.data }, member.tenantId, {
    fieldMessages: ACCOUNT_RPC_FIELD_MESSAGES,
  })
}

/** Activa o desactiva una cuenta (las inactivas no se muestran en el sitio). */
export async function setAccountActive(id: unknown, active: unknown): Promise<ListActionResult> {
  const member = await requireMember(['admin', 'superadmin'])
  const aid = z.uuid().safeParse(id)
  if (!aid.success || typeof active !== 'boolean') return { ok: false, error: MESSAGES.invalid_input }
  return runListRpc('admin_upsert_payment_account', { p_tenant_id: member.tenantId, p_account: { id: aid.data, active } }, member.tenantId)
}

export async function deleteAccount(id: unknown): Promise<ListActionResult> {
  const member = await requireMember(['admin', 'superadmin'])
  const aid = z.uuid().safeParse(id)
  if (!aid.success) return { ok: false, error: MESSAGES.invalid_input }
  return runListRpc('admin_delete_payment_account', { p_id: aid.data }, member.tenantId)
}

/** Nuevo orden: la lista COMPLETA de ids de cuentas del cliente. */
export async function reorderAccounts(ids: unknown): Promise<ListActionResult> {
  const member = await requireMember(['admin', 'superadmin'])
  const parsed = reorderSchema.safeParse(ids)
  if (!parsed.success) return { ok: false, error: MESSAGES.invalid_input }
  return runListRpc('admin_reorder', { p_table: 'payment_accounts', p_ids: parsed.data }, member.tenantId)
}
