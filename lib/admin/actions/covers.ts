'use server'

import { z } from 'zod'
import { requireMember } from '@/lib/admin/session'
import { suspendedWriteError } from '@/lib/admin/suspension'
import { createServerSupabase } from '@/lib/supabase/server'
import { MESSAGES, logApiError } from '@/lib/api/errors'
import { ImageUploadError, removePublicImage, uploadPublicImage } from '@/lib/admin/images'
import { reorderSchema, type ListActionResult } from '@/lib/admin/config-lists'
import { runListRpc } from '@/lib/admin/settings-lists'
import { isPublicAssetUrl } from '@/lib/admin/asset-url'

const COVER_FIELDS = { raffle_id: 'La rifa no es de este sitio.', image_url: 'Imagen no válida.' }
const optionalUuid = z.preprocess((v) => (v === '' || v === undefined ? null : v), z.uuid().nullable())

/** Sube la imagen (`<tenant>/cover/<uuid>.<ext>`) y crea la portada al final, con su rifa enlazada opcional. */
export async function createCover(formData: FormData): Promise<ListActionResult> {
  const member = await requireMember(['admin', 'superadmin'])
  const file = formData.get('file')
  const raffle = optionalUuid.safeParse(formData.get('raffle_id') ?? null)
  if (!(file instanceof File) || !raffle.success) return { ok: false, error: MESSAGES.invalid_input }
  const suspended = await suspendedWriteError(member)
  if (suspended) return { ok: false, error: suspended }
  let url: string
  try {
    url = await uploadPublicImage(member.tenantId, 'cover', file)
  } catch (err) {
    if (err instanceof ImageUploadError) {
      if (err.code === 'internal') logApiError('admin_upload_cover', err.cause ?? err)
      return { ok: false, error: err.code === 'unsupported_type' ? 'Sube una imagen JPG, PNG o WEBP.' : MESSAGES[err.code] }
    }
    logApiError('admin_upload_cover', err)
    return { ok: false, error: MESSAGES.internal }
  }
  if (!isPublicAssetUrl(url, member.tenantId)) {
    // uploadPublicImage siempre devuelve una URL del bucket propio; si no (configuración), no se guarda.
    await removePublicImage(member.tenantId, 'cover', url)
    return { ok: false, error: COVER_FIELDS.image_url }
  }
  const res = await runListRpc(
    'admin_upsert_cover',
    { p_tenant_id: member.tenantId, p_cover: { image_url: url, raffle_id: raffle.data } },
    member.tenantId,
    { special: COVER_FIELDS },
  )
  if (!res.ok) await removePublicImage(member.tenantId, 'cover', url)
  return res
}

/** Cambia la rifa enlazada de una portada (null = sin enlace). */
export async function setCoverRaffle(id: unknown, raffleId: unknown): Promise<ListActionResult> {
  const member = await requireMember(['admin', 'superadmin'])
  const cid = z.uuid().safeParse(id)
  const rid = optionalUuid.safeParse(raffleId)
  if (!cid.success || !rid.success) return { ok: false, error: MESSAGES.invalid_input }
  return runListRpc(
    'admin_upsert_cover',
    { p_tenant_id: member.tenantId, p_cover: { id: cid.data, raffle_id: rid.data } },
    member.tenantId,
    { special: COVER_FIELDS },
  )
}

/** Borra la portada y, si se pudo, su imagen del bucket. */
export async function deleteCover(id: unknown): Promise<ListActionResult> {
  const member = await requireMember(['admin', 'superadmin'])
  const cid = z.uuid().safeParse(id)
  if (!cid.success) return { ok: false, error: MESSAGES.invalid_input }
  const supabase = await createServerSupabase()
  const { data } = await supabase.from('covers').select('image_url').eq('id', cid.data).eq('tenant_id', member.tenantId).maybeSingle()
  const res = await runListRpc('admin_delete_cover', { p_id: cid.data }, member.tenantId)
  if (res.ok && data?.image_url) await removePublicImage(member.tenantId, 'cover', data.image_url as string)
  return res
}

/** Nuevo orden: la lista COMPLETA de ids de portadas del cliente. */
export async function reorderCovers(ids: unknown): Promise<ListActionResult> {
  const member = await requireMember(['admin', 'superadmin'])
  const parsed = reorderSchema.safeParse(ids)
  if (!parsed.success) return { ok: false, error: MESSAGES.invalid_input }
  return runListRpc('admin_reorder', { p_table: 'covers', p_ids: parsed.data }, member.tenantId)
}
