'use server'

import { refresh } from 'next/cache'
import { requireMember, type MemberContext } from '@/lib/admin/session'
import { suspendedWriteError } from '@/lib/admin/suspension'
import { createServerSupabase } from '@/lib/supabase/server'
import { MESSAGES, logApiError, rpcErrorCode } from '@/lib/api/errors'
import { invalidateTenantPublicData } from '@/lib/admin/cache'
import { ImageUploadError, uploadPublicImage } from '@/lib/admin/images'
import { isPublicAssetUrl } from '@/lib/admin/asset-url'
import { getRouletteRaffle, lookupTicket, readDrawHolder, type Holder, type RouletteRaffle, type TicketLookup } from '@/lib/admin/roulette'
import { validWinnerKey, type WinnerSource } from '@/lib/domain/roulette-wheel'

/**
 * Acciones de "Ruleta y ganadores" (solo admin/superadmin). El giro lo decide el servidor
 * (`admin_roulette_spin`, pgcrypto); el navegador solo anima el resultado. Registrar o quitar el
 * ganador invalida los datos públicos del cliente para que el sitio lo muestre al instante.
 */

type Fail = { ok: false; error: string }

export type SpinResult =
  | {
      ok: true
      drawId: string
      number: number
      sign: number
      holderMasked: string
      holder: Holder
      /** El giro no tiene contacto (`contact_id` null). */
      contactDeleted: boolean
      /** No se pudo leer el titular completo (se muestra el enmascarado). */
      holderError: boolean
      totalPaid: number
    }
  | Fail

export type SetWinnerResult = { ok: true; sold: boolean; winnerTicket: string; winnerName: string } | Fail

export type LookupResult = ({ ok: true } & TicketLookup) | Fail

export type UploadWinnerImageResult = { ok: true; url: string } | Fail

const NO_PAID = 'Esta rifa todavía no tiene boletos pagados.'
const SPIN_RETRY = 'Los boletos pagados cambiaron durante el giro. Vuelve a girar.'
const BAD_KEY = 'Revisa el número y el signo.'

async function context(raffleId: unknown): Promise<{ member: MemberContext; raffle: RouletteRaffle } | Fail> {
  const member = await requireMember(['admin', 'superadmin'])
  if (typeof raffleId !== 'string') return { ok: false, error: MESSAGES.invalid_input }
  try {
    const raffle = await getRouletteRaffle(member.tenantId, raffleId)
    return raffle ? { member, raffle } : { ok: false, error: MESSAGES.not_found }
  } catch (err) {
    logApiError('admin_roulette_raffle', err)
    return { ok: false, error: MESSAGES.internal }
  }
}

/** Fallo de la RPC; `invalidInput` = texto de `invalid_input` propio de la acción (por defecto el genérico). */
function rpcFailure(name: string, error: { code?: string; message?: string }, invalidInput: string = MESSAGES.invalid_input): Fail {
  const msg = error.message?.trim()
  if (msg === 'no_paid_tickets') return { ok: false, error: NO_PAID }
  if (msg === 'spin_retry') return { ok: false, error: SPIN_RETRY }
  const code = rpcErrorCode(error)
  if (code === 'internal') logApiError(name, error)
  return { ok: false, error: code === 'invalid_input' ? invalidInput : MESSAGES[code] }
}

/** Gira la ruleta: el servidor elige un boleto pagado al azar y guarda el giro en el historial. */
export async function spinRoulette(raffleId: string): Promise<SpinResult> {
  const ctx = await context(raffleId)
  if ('ok' in ctx) return ctx
  const supabase = await createServerSupabase()
  const { data, error } = await supabase.rpc('admin_roulette_spin', { p_raffle_id: ctx.raffle.id })
  if (error) return rpcFailure('admin_roulette_spin', error)
  const d = data as { draw_id: string; number: number; sign: number; holder_masked: string; total_paid: number }
  let holder: Holder = null
  let contactDeleted = false
  let holderError = false
  try {
    ;({ holder, contactDeleted } = await readDrawHolder(ctx.member.tenantId, d.draw_id))
  } catch (err) {
    // El giro ya quedó guardado: se muestra con el nombre enmascarado (no como "contacto eliminado").
    holderError = true
    logApiError('admin_roulette_holder', err)
  }
  // Sin refresh aquí: el cliente refresca el historial cuando la rueda se detiene.
  return {
    ok: true,
    drawId: d.draw_id,
    number: Number(d.number),
    sign: Number(d.sign),
    holderMasked: d.holder_masked ?? '',
    holder,
    contactDeleted,
    holderError,
    totalPaid: Number(d.total_paid),
  }
}

/** Busca el boleto (número + signo) para el ganador por Lotería Nacional. */
export async function lookupWinnerTicket(raffleId: string, number: number, sign: number): Promise<LookupResult> {
  const ctx = await context(raffleId)
  if ('ok' in ctx) return ctx
  if (!validWinnerKey(ctx.raffle, number, sign)) return { ok: false, error: BAD_KEY }
  try {
    return { ok: true, ...(await lookupTicket(ctx.member.tenantId, ctx.raffle.id, number, sign)) }
  } catch (err) {
    logApiError('admin_lookup_winner', err)
    return { ok: false, error: MESSAGES.internal }
  }
}

/** Registra el ganador de la rifa (nombre enmascarado en el sitio; "Número no vendido" si no está pagado). */
export async function setWinner(
  raffleId: string,
  number: number,
  sign: number,
  source: WinnerSource,
  image: string | null,
): Promise<SetWinnerResult> {
  const ctx = await context(raffleId)
  if ('ok' in ctx) return ctx
  if (!validWinnerKey(ctx.raffle, number, sign)) return { ok: false, error: BAD_KEY }
  if (source !== 'roulette' && source !== 'lottery' && source !== 'manual') return { ok: false, error: MESSAGES.invalid_input }
  const img = typeof image === 'string' && image.trim() ? image.trim() : null
  if (img !== null && !isPublicAssetUrl(img, ctx.member.tenantId)) return { ok: false, error: 'Imagen no válida.' }
  const supabase = await createServerSupabase()
  const { data, error } = await supabase.rpc('admin_set_winner', {
    p_raffle_id: ctx.raffle.id,
    p_number: number,
    p_sign: sign,
    p_source: source,
    p_image: img,
  })
  if (error) return rpcFailure('admin_set_winner', error, BAD_KEY)
  invalidateTenantPublicData(ctx.member.tenantId)
  refresh()
  const d = data as { sold: boolean; winner_ticket: string; winner_name: string }
  return { ok: true, sold: !!d.sold, winnerTicket: d.winner_ticket, winnerName: d.winner_name }
}

/** Quita el ganador de la rifa (número, nombre e imagen). */
export async function clearWinner(raffleId: string): Promise<{ ok: true } | Fail> {
  const ctx = await context(raffleId)
  if ('ok' in ctx) return ctx
  const supabase = await createServerSupabase()
  const { error } = await supabase.rpc('admin_clear_winner', { p_raffle_id: ctx.raffle.id })
  if (error) return rpcFailure('admin_clear_winner', error)
  invalidateTenantPublicData(ctx.member.tenantId)
  refresh()
  return { ok: true }
}

/** Sube la imagen del ganador (`<tenant>/winner/<uuid>.<ext>`); se guarda al registrar el ganador. */
export async function uploadWinnerImage(formData: FormData): Promise<UploadWinnerImageResult> {
  const member = await requireMember(['admin', 'superadmin'])
  const file = formData.get('file')
  if (!(file instanceof File)) return { ok: false, error: MESSAGES.invalid_input }
  const suspended = await suspendedWriteError(member)
  if (suspended) return { ok: false, error: suspended }
  try {
    return { ok: true, url: await uploadPublicImage(member.tenantId, 'winner', file) }
  } catch (err) {
    if (err instanceof ImageUploadError) {
      if (err.code === 'internal') logApiError('admin_upload_winner', err.cause ?? err)
      return { ok: false, error: err.code === 'unsupported_type' ? 'Sube una imagen JPG, PNG o WEBP.' : MESSAGES[err.code] }
    }
    logApiError('admin_upload_winner', err)
    return { ok: false, error: MESSAGES.internal }
  }
}
