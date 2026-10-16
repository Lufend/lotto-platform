'use server'

import { z } from 'zod'
import { requireMember } from '@/lib/admin/session'
import { MESSAGES } from '@/lib/api/errors'
import { issuesByKey } from '@/lib/admin/schemas'
import {
  SELLER_HAS_USER_MESSAGE,
  SELLER_RPC_FIELD_MESSAGES,
  reorderSchema,
  sellerSchema,
  type ListActionResult,
} from '@/lib/admin/config-lists'
import { runListRpc } from '@/lib/admin/settings-lists'

/** Crea (sin id, se agrega al final) o actualiza un vendedor. */
export async function saveSeller(input: unknown): Promise<ListActionResult> {
  const member = await requireMember(['admin', 'superadmin'])
  const parsed = sellerSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: 'Revisa los campos marcados.', fieldErrors: issuesByKey(parsed.error) }
  return runListRpc('admin_upsert_seller', { p_tenant_id: member.tenantId, p_seller: parsed.data }, member.tenantId, {
    fieldMessages: SELLER_RPC_FIELD_MESSAGES,
  })
}

/** Mete o saca al vendedor de la rotación del botón de WhatsApp y de la atribución de apartados. */
export async function setSellerRotation(id: unknown, inRotation: unknown): Promise<ListActionResult> {
  const member = await requireMember(['admin', 'superadmin'])
  const sid = z.uuid().safeParse(id)
  if (!sid.success || typeof inRotation !== 'boolean') return { ok: false, error: MESSAGES.invalid_input }
  return runListRpc('admin_upsert_seller', { p_tenant_id: member.tenantId, p_seller: { id: sid.data, in_rotation: inRotation } }, member.tenantId)
}

/** Borra el vendedor; si tiene un usuario del panel ligado, la RPC lo impide ('seller_has_user'). */
export async function deleteSeller(id: unknown): Promise<ListActionResult> {
  const member = await requireMember(['admin', 'superadmin'])
  const sid = z.uuid().safeParse(id)
  if (!sid.success) return { ok: false, error: MESSAGES.invalid_input }
  return runListRpc('admin_delete_seller', { p_seller_id: sid.data }, member.tenantId, {
    special: { seller_has_user: SELLER_HAS_USER_MESSAGE },
  })
}

/** Nuevo orden: la lista COMPLETA de ids de vendedores del cliente. */
export async function reorderSellers(ids: unknown): Promise<ListActionResult> {
  const member = await requireMember(['admin', 'superadmin'])
  const parsed = reorderSchema.safeParse(ids)
  if (!parsed.success) return { ok: false, error: MESSAGES.invalid_input }
  return runListRpc('admin_reorder', { p_table: 'sellers', p_ids: parsed.data }, member.tenantId)
}
