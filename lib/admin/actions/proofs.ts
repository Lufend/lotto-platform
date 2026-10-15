'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'
import { requireMember, type MemberContext } from '@/lib/admin/session'
import { createServerSupabase } from '@/lib/supabase/server'
import { MESSAGES, logApiError, rpcErrorCode, type RpcErrorCode } from '@/lib/api/errors'
import { invalidateTenantPublicData } from '@/lib/admin/cache'
import { getTicketsRaffle } from '@/lib/admin/tickets'
import { fullNameOf } from '@/lib/admin/proofs'
import { paymentConfirmedWaLink } from '@/lib/admin/messages'
import { getTenantConfig } from '@/lib/public-data'
import { loadPublicTenant } from '@/lib/tenant'
import type { TicketKey } from '@/lib/admin/ticket-list'

/**
 * Revisión de comprobantes (admin, superadmin o vendedor: la RPC exige que el vendedor sea el de las
 * reservas del contacto). El comprobante se busca en el tenant del miembro; el tenant nunca sale del input.
 * Tras escribir: invalida los datos públicos del cliente y refresca la cola.
 */

export type ApproveResult =
  | { ok: true; paid: number; fullName: string; whatsappUrl: string | null }
  | { ok: false; error: string }
export type RejectResult = { ok: true; returned: number } | { ok: false; error: string }

const PANEL_MESSAGES: Partial<Record<RpcErrorCode, string>> = {
  not_found: 'No encontramos el comprobante.',
  invalid_input: 'El comprobante ya fue revisado o los datos no son válidos. Recarga la página.',
}
const message = (code: RpcErrorCode) => PANEL_MESSAGES[code] ?? MESSAGES[code]

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const RETRYABLE = new Set(['40P01', '40001'])

const itemsSchema = z
  .array(z.object({ number: z.number().int().min(0).max(2147483647), sign: z.number().int().min(0).max(12) }))
  .min(1)
  .max(1000)

type Proof = { id: string; raffle_id: string; contact_id: string }
type SessionClient = Awaited<ReturnType<typeof createServerSupabase>>

/** Comprobante del tenant del miembro (RLS además limita al vendedor), o un error para el usuario. */
async function loadProof(supabase: SessionClient, member: MemberContext, proofId: unknown): Promise<Proof | { error: string }> {
  if (typeof proofId !== 'string' || !UUID.test(proofId)) return { error: MESSAGES.invalid_input }
  const { data, error } = await supabase
    .from('payment_proofs')
    .select('id, raffle_id, contact_id')
    .eq('id', proofId)
    .eq('tenant_id', member.tenantId)
    .maybeSingle()
  if (error) {
    logApiError('admin_proof_read', error)
    return { error: MESSAGES.internal }
  }
  return data ? (data as Proof) : { error: PANEL_MESSAGES.not_found! }
}

async function review(supabase: SessionClient, args: Record<string, unknown>) {
  let res = await supabase.rpc('admin_review_proof', args)
  if (res.error && RETRYABLE.has(String(res.error.code))) res = await supabase.rpc('admin_review_proof', args)
  return res
}

function failure(error: { code?: string; message?: string }): { ok: false; error: string } {
  const code = rpcErrorCode(error)
  if (code === 'internal') logApiError('admin_review_proof', error)
  return { ok: false, error: message(code) }
}

/**
 * Aprueba: los `items` (los boletos en revisión que el admin vio y marcó, 1–1000) pasan a pagado.
 * Nunca se manda `p_items = null`: la RPC pagaría todo lo que esté en revisión al ejecutarse, incluso
 * boletos de un comprobante más nuevo que el admin no revisó.
 */
export async function approveProof(proofId: string, items: TicketKey[]): Promise<ApproveResult> {
  const member = await requireMember()
  const supabase = await createServerSupabase()
  const proof = await loadProof(supabase, member, proofId)
  if ('error' in proof) return { ok: false, error: proof.error }
  const parsed = itemsSchema.safeParse(items)
  if (!parsed.success) return { ok: false, error: 'Elige entre 1 y 1000 boletos.' }
  const pItems = parsed.data

  const { data, error } = await review(supabase, { p_proof_id: proof.id, p_approve: true, p_reason: null, p_items: pItems })
  if (error) return failure(error)
  invalidateTenantPublicData(member.tenantId)
  refresh()
  const paid = Number((data as { paid?: number } | null)?.paid ?? 0)

  // Enlace "pago confirmado" (mejor esfuerzo: si falla la lectura, el pago ya quedó registrado).
  let whatsappUrl: string | null = null
  let fullName = ''
  try {
    const [raffle, contact, tickets, config, tenant] = await Promise.all([
      getTicketsRaffle(member.tenantId, proof.raffle_id),
      supabase.from('contacts').select('phone, name, last_name').eq('id', proof.contact_id).eq('tenant_id', member.tenantId).maybeSingle(),
      supabase.from('tickets').select('number').eq('raffle_id', proof.raffle_id).eq('contact_id', proof.contact_id).eq('status', 'paid'),
      getTenantConfig(member.tenantId),
      loadPublicTenant(member.tenantId),
    ])
    if (contact.error || tickets.error) throw contact.error ?? tickets.error
    const c = contact.data as { phone: string; name: string | null; last_name: string | null } | null
    const numbers = ((tickets.data ?? []) as { number: number }[]).map((t) => Number(t.number))
    if (c) fullName = fullNameOf(c.name, c.last_name)
    if (raffle && c && numbers.length > 0) {
      whatsappUrl = paymentConfirmedWaLink({
        template: config.templates.payment_confirmed,
        countryCode: tenant.phone_country_code,
        phone: c.phone,
        raffleName: raffle.name,
        fullName,
        numbers,
        digits: raffle.digits,
      })
    }
  } catch (err) {
    logApiError('admin_proof_message', err)
  }
  return { ok: true, paid, fullName, whatsappUrl }
}

/** Rechaza con motivo (≤ 200): los boletos en revisión vuelven a apartado con nueva fecha límite. */
export async function rejectProof(proofId: string, reason: string): Promise<RejectResult> {
  const member = await requireMember()
  const r = typeof reason === 'string' ? reason.trim() : ''
  if (!r || r.length > 200) return { ok: false, error: 'Escribe el motivo (máx 200 caracteres).' }
  const supabase = await createServerSupabase()
  const proof = await loadProof(supabase, member, proofId)
  if ('error' in proof) return { ok: false, error: proof.error }
  const { data, error } = await review(supabase, { p_proof_id: proof.id, p_approve: false, p_reason: r, p_items: null })
  if (error) return failure(error)
  invalidateTenantPublicData(member.tenantId)
  refresh()
  return { ok: true, returned: Number((data as { returned?: number } | null)?.returned ?? 0) }
}
