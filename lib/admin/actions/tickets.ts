'use server'

import { randomUUID } from 'node:crypto'
import { headers } from 'next/headers'
import { refresh } from 'next/cache'
import { z } from 'zod'
import { requireMember, type MemberContext, type Role } from '@/lib/admin/session'
import { createServerSupabase } from '@/lib/supabase/server'
import { MESSAGES, logApiError, rpcErrorCode, type RpcErrorCode } from '@/lib/api/errors'
import { invalidateTenantPublicData } from '@/lib/admin/cache'
import { getTicketsRaffle, type TicketsRaffle } from '@/lib/admin/tickets'
import { normalizePhone } from '@/lib/domain/phone'
import type { ReserveResult } from '@/lib/domain/reservation-message'
import { MAX_MANUAL_NUMBERS } from '@/lib/admin/number-list'
import { loadReservationMessageContext, reservationWhatsAppUrl, siteOrigin } from '@/lib/reservation-whatsapp'
import { IMPORT_CHUNK, type TicketKey } from '@/lib/admin/ticket-list'

/**
 * Acciones de la pantalla de Boletos. Cada una exige su rol (`requireMember` + lista) y verifica que la
 * rifa sea del cliente del miembro (el tenant nunca sale del input). El vendedor solo puede marcar pagado
 * y comentar (las RPC además exigen que los boletos sean suyos). Tras escribir: invalida los datos públicos
 * del cliente y refresca la tabla.
 */

export type BulkResult = { ok: true; count: number } | { ok: false; error: string }

const ADMIN: Role[] = ['admin', 'superadmin']
const ANY: Role[] = ['admin', 'superadmin', 'seller']
const RETRYABLE = new Set(['40P01', '40001'])

/** Textos del panel que difieren de los del sitio público. */
const PANEL_MESSAGES: Partial<Record<RpcErrorCode, string>> = {
  blocked: 'Este teléfono está bloqueado.',
  closed: 'La rifa está cerrada o no está a la venta.',
  not_found: 'No encontramos la rifa.',
}

const message = (code: RpcErrorCode) => PANEL_MESSAGES[code] ?? MESSAGES[code]

const itemsSchema = z
  .array(z.object({ number: z.number().int().min(0).max(2147483647), sign: z.number().int().min(0).max(12) }))
  .min(1)
  .max(1000)

type Ctx = { member: MemberContext; raffle: TicketsRaffle }

async function context(raffleId: unknown, roles: Role[]): Promise<Ctx | { error: string }> {
  const member = await requireMember()
  if (!roles.includes(member.role)) return { error: MESSAGES.forbidden }
  if (typeof raffleId !== 'string') return { error: MESSAGES.invalid_input }
  try {
    const raffle = await getTicketsRaffle(member.tenantId, raffleId)
    return raffle ? { member, raffle } : { error: MESSAGES.not_found }
  } catch (err) {
    logApiError('admin_tickets_raffle', err)
    return { error: MESSAGES.internal }
  }
}

function rpcFailure(name: string, error: { code?: string; message?: string }): { ok: false; error: string } {
  const code = rpcErrorCode(error)
  if (code === 'internal') logApiError(name, error)
  return { ok: false, error: message(code) }
}

async function rpc(name: string, args: Record<string, unknown>) {
  const supabase = await createServerSupabase()
  let res = await supabase.rpc(name, args)
  if (res.error && RETRYABLE.has(String(res.error.code))) res = await supabase.rpc(name, args)
  return res
}

function changed(tenantId: string, doRefresh = true) {
  invalidateTenantPublicData(tenantId)
  if (doRefresh) refresh()
}

async function bulk(
  name: string,
  roles: Role[],
  raffleId: unknown,
  items: unknown,
  extra: (ctx: Ctx) => Record<string, unknown> | { error: string },
): Promise<BulkResult> {
  const ctx = await context(raffleId, roles)
  if ('error' in ctx) return { ok: false, error: ctx.error }
  const parsed = itemsSchema.safeParse(items)
  if (!parsed.success) return { ok: false, error: 'Selecciona entre 1 y 1000 boletos.' }
  const args = extra(ctx)
  if ('error' in args && typeof args.error === 'string') return { ok: false, error: args.error }
  const { data, error } = await rpc(name, { p_raffle_id: ctx.raffle.id, p_items: parsed.data, ...args })
  if (error) return rpcFailure(name, error)
  changed(ctx.member.tenantId)
  return { ok: true, count: Number(data ?? 0) }
}

/** Apartado/en revisión → pagado. Admin o vendedor (solo sus boletos). */
export async function markPaid(raffleId: string, items: TicketKey[]): Promise<BulkResult> {
  return bulk('admin_mark_paid', ANY, raffleId, items, () => ({}))
}

/** Libera boletos no pagados con motivo obligatorio (≤ 200). Solo admin. */
export async function releaseTickets(raffleId: string, items: TicketKey[], reason: string): Promise<BulkResult> {
  return bulk('admin_release', ADMIN, raffleId, items, () => {
    const r = typeof reason === 'string' ? reason.trim() : ''
    if (!r || r.length > 200) return { error: 'Escribe el motivo (máx 200 caracteres).' }
    return { p_reason: r }
  })
}

export type ReassignInput = { phone: string; name: string; lastName: string; state: string }

/** Pasa los boletos a otro titular (se crea o actualiza el contacto). Solo admin. */
export async function reassignTickets(raffleId: string, items: TicketKey[], to: ReassignInput): Promise<BulkResult> {
  return bulk('admin_reassign', ADMIN, raffleId, items, () => {
    const phone = normalizePhone(String(to?.phone ?? ''))
    const name = String(to?.name ?? '').trim()
    const lastName = String(to?.lastName ?? '').trim()
    const state = String(to?.state ?? '').trim()
    if (!phone) return { error: 'Teléfono inválido (10 dígitos).' }
    if (!name || name.length > 100 || lastName.length > 100 || state.length > 100) return { error: 'Escribe el nombre (máx 100 caracteres).' }
    return {
      p_phone: phone,
      p_name: name.toLocaleUpperCase('es-MX'),
      p_last_name: lastName.toLocaleUpperCase('es-MX'),
      p_state: state.toLocaleUpperCase('es-MX'),
    }
  })
}

/** Comentario interno (vacío = borrar; ≤ 500). Admin o vendedor (solo sus boletos). */
export async function commentTickets(raffleId: string, items: TicketKey[], comment: string): Promise<BulkResult> {
  return bulk('admin_comment', ANY, raffleId, items, () => {
    const c = typeof comment === 'string' ? comment.trim() : ''
    if (c.length > 500) return { error: 'El comentario es muy largo (máx 500 caracteres).' }
    return { p_comment: c }
  })
}

// Apartado manual -------------------------------------------------------------------------------

export type ManualReserveInput = {
  raffleId: string
  numbers: number[]
  sign: number | null
  phone: string
  name: string
  lastName: string
  state: string
  idempotencyKey: string
}

export type ManualReserveResult =
  | { ok: true; result: ReserveResult; waUrl: string | null }
  | { ok: false; error: string }

const manualSchema = z.object({
  raffleId: z.string(),
  numbers: z.array(z.number().int().min(0).max(2147483647)).min(1).max(MAX_MANUAL_NUMBERS),
  sign: z.number().int().min(0).max(12).nullable(),
  phone: z.string().max(40),
  name: z.string().trim().min(1).max(100),
  lastName: z.string().trim().max(100),
  state: z.string().trim().max(100),
  idempotencyKey: z.uuid(),
})

type Contact = { phone: string; name: string; lastName: string; state: string }

function reservePayload(raffle: TicketsRaffle, c: Contact, numbers: number[], sign: number | null, key: string) {
  return {
    raffle_id: raffle.id,
    phone: c.phone,
    name: c.name.toLocaleUpperCase('es-MX'),
    last_name: c.lastName.toLocaleUpperCase('es-MX'),
    state: c.state.toLocaleUpperCase('es-MX'),
    numbers,
    sign: raffle.is_sign ? sign : null,
    source: null,
    idempotency_key: key,
  }
}

/** Aparta números a nombre de un cliente (`admin_manual_reserve`, sin límites de uso). Solo admin. */
export async function manualReserve(input: ManualReserveInput): Promise<ManualReserveResult> {
  const ctx = await context(input?.raffleId, ADMIN)
  if ('error' in ctx) return { ok: false, error: ctx.error }
  const parsed = manualSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: MESSAGES.invalid_input }
  const body = parsed.data
  const { raffle, member } = ctx
  const phone = normalizePhone(body.phone)
  if (!phone) return { ok: false, error: 'Teléfono inválido (10 dígitos).' }
  if (raffle.is_sign && !(body.sign && body.sign >= 1 && body.sign <= 12)) return { ok: false, error: 'Elige el signo.' }
  if (new Set(body.numbers).size !== body.numbers.length) return { ok: false, error: 'Hay números repetidos.' }
  if (body.numbers.length > raffle.max_per_reservation) {
    return { ok: false, error: `Esta rifa permite máximo ${raffle.max_per_reservation} números por apartado.` }
  }

  const contact = { phone, name: body.name, lastName: body.lastName, state: body.state }
  const payload = reservePayload(raffle, contact, body.numbers, body.sign, body.idempotencyKey)
  const { data, error } = await rpc('admin_manual_reserve', { p_payload: payload })
  if (error) return rpcFailure('admin_manual_reserve', error)
  const result = data as ReserveResult
  changed(member.tenantId)

  let waUrl: string | null = null
  if (result.folio) {
    try {
      const h = await headers()
      const msgCtx = await loadReservationMessageContext(member.tenantId, raffle.id)
      waUrl = reservationWhatsAppUrl(msgCtx, {
        raffle,
        result,
        fullName: `${payload.name} ${payload.last_name}`.trim(),
        phone,
        sign: payload.sign,
        paymentsUrl: `${siteOrigin(h, 'localhost')}/pagos`,
        to: phone,
      })
    } catch (err) {
      logApiError('admin_manual_reserve_message', err)
    }
  }
  return { ok: true, result, waUrl }
}

// Importación -----------------------------------------------------------------------------------

export type ImportRowInput = {
  number: number
  sign: number
  phone: string
  name: string
  last_name: string
  state: string
  paid: boolean
}

export type ImportSummary = {
  reserved: number
  replaced: { original: number; replacement: number }[]
  rejected: number[]
  paid: number
  errors: string[]
}

export type ImportResult = { ok: true; summary: ImportSummary } | { ok: false; error: string }

const importSchema = z
  .array(
    z.object({
      number: z.number().int().min(0).max(2147483647),
      sign: z.number().int().min(0).max(12),
      phone: z.string().max(40),
      name: z.string().trim().min(1).max(100),
      last_name: z.string().trim().max(100),
      state: z.string().trim().max(100),
      paid: z.boolean(),
    }),
  )
  .min(1)
  .max(IMPORT_CHUNK)

/** Últimos 4 dígitos (los errores del resumen no repiten el teléfono completo). */
const tail = (phone: string) => `…${phone.slice(-4)}`

/**
 * Importa un bloque de filas (≤ 500): agrupa por teléfono y signo → `admin_manual_reserve` (en partes de
 * `max_per_reservation`), luego `admin_mark_paid` de los números con `paid` que quedaron apartados tal cual
 * (los reemplazos no se marcan pagados). Solo admin. `last` = último bloque (refresca la tabla).
 */
export async function importTickets(raffleId: string, rows: ImportRowInput[], last = true): Promise<ImportResult> {
  const ctx = await context(raffleId, ADMIN)
  if ('error' in ctx) return { ok: false, error: ctx.error }
  const parsed = importSchema.safeParse(rows)
  if (!parsed.success) return { ok: false, error: MESSAGES.invalid_input }
  const { raffle, member } = ctx
  const summary: ImportSummary = { reserved: 0, replaced: [], rejected: [], paid: 0, errors: [] }

  const groups = new Map<string, { contact: Contact; sign: number; rows: ImportRowInput[] }>()
  for (const r of parsed.data) {
    const phone = normalizePhone(r.phone)
    if (!phone) {
      summary.errors.push(`Número ${r.number}: teléfono inválido.`)
      continue
    }
    const key = `${phone}:${r.sign}`
    const g = groups.get(key) ?? { contact: { phone, name: r.name, lastName: r.last_name, state: r.state }, sign: r.sign, rows: [] }
    g.rows.push(r)
    groups.set(key, g)
  }

  const toPay: TicketKey[] = []
  let wrote = false
  const size = Math.max(1, raffle.max_per_reservation)
  for (const g of groups.values()) {
    for (let i = 0; i < g.rows.length; i += size) {
      const part = g.rows.slice(i, i + size)
      const payload = reservePayload(raffle, g.contact, part.map((r) => r.number), g.sign, randomUUID())
      const { data, error } = await rpc('admin_manual_reserve', { p_payload: payload })
      if (error) {
        const code = rpcErrorCode(error)
        if (code === 'internal') logApiError('admin_import_reserve', error)
        summary.errors.push(`Tel. ${tail(g.contact.phone)} (${part.length} números): ${message(code)}`)
        continue
      }
      wrote = true
      const res = data as ReserveResult
      const ok = new Set(res.ok)
      summary.reserved += res.ok.length
      summary.replaced.push(...res.replaced)
      summary.rejected.push(...res.rejected)
      for (const r of part) if (r.paid && ok.has(r.number)) toPay.push({ number: r.number, sign: raffle.is_sign ? g.sign : 0 })
    }
  }

  for (let i = 0; i < toPay.length; i += 1000) {
    const { data, error } = await rpc('admin_mark_paid', { p_raffle_id: raffle.id, p_items: toPay.slice(i, i + 1000) })
    if (error) {
      const code = rpcErrorCode(error)
      if (code === 'internal') logApiError('admin_import_paid', error)
      summary.errors.push(`No se pudieron marcar pagados ${Math.min(1000, toPay.length - i)} boletos: ${message(code)}`)
      continue
    }
    summary.paid += Number(data ?? 0)
  }

  if (wrote) changed(member.tenantId, last)
  else if (last) refresh()
  return { ok: true, summary }
}
