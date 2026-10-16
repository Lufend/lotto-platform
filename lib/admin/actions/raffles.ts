'use server'

import { refresh } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireMember } from '@/lib/admin/session'
import { suspendedWriteError } from '@/lib/admin/suspension'
import { createServerSupabase } from '@/lib/supabase/server'
import { MESSAGES, logApiError, rpcFieldError } from '@/lib/api/errors'
import { RPC_FIELD_MESSAGES, SHAPE_FIELDS, fieldErrors, raffleSchema, type RaffleField } from '@/lib/admin/schemas'
import { raffleSellerIds } from '@/lib/admin/raffles'
import { ImageUploadError, uploadPublicImage } from '@/lib/admin/images'
import { invalidateTenantPublicData } from '@/lib/admin/cache'
import { cleanPrizeHtml } from '@/lib/admin/html-save'
import { ASSET_URL_MESSAGE, isPublicAssetUrl } from '@/lib/admin/asset-url'

export type FieldErrors = Partial<Record<RaffleField, string>>

export type SaveRaffleResult =
  | { ok: true; id: string }
  | { ok: false; error: string; fieldErrors?: FieldErrors }

const FIELDS = new Set<string>(Object.keys(raffleSchema.shape))

/** Texto opcional: vacío → null. */
const orNull = (s: string | null) => (s && s.trim() ? s : null)

/**
 * Crea o actualiza una rifa con `admin_upsert_raffle` (sesión del usuario) y, si cambiaron, sus
 * vendedores con `admin_set_raffle_sellers`. Al crear redirige al editor; al actualizar refresca.
 */
export async function saveRaffle(input: unknown): Promise<SaveRaffleResult> {
  const member = await requireMember(['admin', 'superadmin'])
  const parsed = raffleSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, error: 'Revisa los campos marcados.', fieldErrors: fieldErrors(parsed.error) }
  }
  const { id, packages, seller_ids, ...r } = parsed.data
  // Imágenes: solo del bucket de este cliente (zod ya exigió el bucket del proyecto).
  const foreign: FieldErrors = {}
  if (r.prize_images.some((u) => !isPublicAssetUrl(u, member.tenantId))) foreign.prize_images = ASSET_URL_MESSAGE
  if (r.ticket_prize_image && !isPublicAssetUrl(r.ticket_prize_image, member.tenantId)) foreign.ticket_prize_image = ASSET_URL_MESSAGE
  if (Object.keys(foreign).length) return { ok: false, error: 'Revisa los campos marcados.', fieldErrors: foreign }
  const raffle = {
    ...r,
    code: r.code.trim(),
    name: r.name.trim(),
    title: r.title.trim(),
    prize_html: cleanPrizeHtml(r.prize_html),
    reserved_ticket_message: orNull(r.reserved_ticket_message),
    extra_message: orNull(r.extra_message),
    reminder_1: orNull(r.reminder_1),
    reminder_2: orNull(r.reminder_2),
  }

  const supabase = await createServerSupabase()
  const { data, error } = await supabase.rpc('admin_upsert_raffle', {
    p_tenant_id: member.tenantId,
    p_raffle: id ? { id, ...raffle } : raffle,
    p_packages: packages,
  })
  if (error || typeof data !== 'string') {
    return rpcFailure('admin_upsert_raffle', error ?? { message: 'sin id' })
  }
  const savedId = data
  invalidateTenantPublicData(member.tenantId)

  let sellersError: string | null = null
  try {
    const current = id ? await raffleSellerIds(member.tenantId, savedId) : []
    const same = current.length === seller_ids.length && current.every((s) => seller_ids.includes(s))
    if (!same) {
      const { error: e } = await supabase.rpc('admin_set_raffle_sellers', { p_raffle_id: savedId, p_seller_ids: seller_ids })
      if (e) {
        const f = rpcFieldError(e)
        if (f.code === 'internal') logApiError('admin_set_raffle_sellers', e)
        sellersError = f.code === 'invalid_input' ? RPC_FIELD_MESSAGES.seller_ids! : MESSAGES[f.code]
      }
    }
  } catch (err) {
    logApiError('admin_set_raffle_sellers', err)
    sellersError = MESSAGES.internal
  }

  if (!id) redirect(`/admin/rifas/${savedId}?creada=1${sellersError ? '&vendedores=error' : ''}`)
  refresh()
  if (sellersError) {
    return { ok: false, error: `La rifa se guardó, pero no los vendedores: ${sellersError}`, fieldErrors: { seller_ids: sellersError } }
  }
  return { ok: true, id: savedId }
}

function rpcFailure(name: string, error: { message?: string; details?: string | null; code?: string }): SaveRaffleResult {
  const { code, field } = rpcFieldError(error)
  if (code === 'internal') {
    logApiError(name, error)
    return { ok: false, error: MESSAGES.internal }
  }
  if (code === 'raffle_has_tickets') {
    const fe: FieldErrors = {}
    for (const f of SHAPE_FIELDS) fe[f] = MESSAGES.raffle_has_tickets
    return { ok: false, error: MESSAGES.raffle_has_tickets, fieldErrors: fe }
  }
  if (code === 'invalid_input' && field) {
    const key = (field === 'opportunity_offsets' || FIELDS.has(field) ? field : null) as RaffleField | null
    const message = RPC_FIELD_MESSAGES[field] ?? MESSAGES.invalid_input
    return key ? { ok: false, error: 'Revisa los campos marcados.', fieldErrors: { [key]: message } } : { ok: false, error: message }
  }
  return { ok: false, error: MESSAGES[code] }
}

export type UploadImageResult = { ok: true; url: string } | { ok: false; error: string }

/** Sube una imagen del premio (`kind=prize`) o del boleto (`kind=ticket`) y devuelve su URL pública. */
export async function uploadRaffleImage(formData: FormData): Promise<UploadImageResult> {
  const member = await requireMember(['admin', 'superadmin'])
  const kind = formData.get('kind')
  const file = formData.get('file')
  if ((kind !== 'prize' && kind !== 'ticket') || !(file instanceof File)) return { ok: false, error: MESSAGES.invalid_input }
  const suspended = await suspendedWriteError(member)
  if (suspended) return { ok: false, error: suspended }
  try {
    return { ok: true, url: await uploadPublicImage(member.tenantId, kind, file) }
  } catch (err) {
    if (err instanceof ImageUploadError) {
      if (err.code === 'internal') logApiError('admin_upload_image', err.cause ?? err)
      return { ok: false, error: err.code === 'unsupported_type' ? 'Sube una imagen JPG, PNG o WEBP.' : MESSAGES[err.code] }
    }
    logApiError('admin_upload_image', err)
    return { ok: false, error: MESSAGES.internal }
  }
}
