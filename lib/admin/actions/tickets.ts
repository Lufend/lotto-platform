'use server'

import { randomUUID } from 'node:crypto'
import { refresh } from 'next/cache'
import { z } from 'zod'
import { requireMember, type MemberContext, type Role } from '@/lib/admin/session'
import { createServerSupabase } from '@/lib/supabase/server'
import { MESSAGES, logApiError, rpcErrorCode, type RpcErrorCode } from '@/lib/api/errors'
import { invalidateTenantPublicData } from '@/lib/admin/cache'
import { getTicketsRaffle, type TicketsRaffle } from '@/lib/admin/tickets'
import { normalizePhone } from '@/lib/domain/phone'
import type { ReserveResult } from '@/lib/domain/reserve-ui'
import { MAX_MANUAL_NUMBERS } from '@/lib/admin/number-list'
import { IMPORT_CHUNK, type TicketKey } from '@/lib/admin/ticket-list'
import {
  IMPORT_CONCURRENCY,
  classifyReserve,
  emptySummary,
  failRows,
  mapLimit,
  mergeSummary,
  sortFailures,
  type ImportSummary,
} from '@/lib/admin/import-report'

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
  | { ok: true; result: ReserveResult }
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

/**
 * Aparta números a nombre de un cliente (`admin_manual_reserve`, sin límites de uso). Solo admin.
 * El panel nunca reemplaza números ocupados (0018): quedan en `rejected`.
 */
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

  return { ok: true, result }
}

// Importación -----------------------------------------------------------------------------------

export type ImportRowInput = {
  /** Línea del archivo (para el reporte por fila). */
  line: number
  number: number
  sign: number
  phone: string
  name: string
  last_name: string
  state: string
  paid: boolean
}

export type { ImportSummary, ImportFailure } from '@/lib/admin/import-report'

export type ImportResult = { ok: true; summary: ImportSummary } | { ok: false; error: string }

const importSchema = z
  .array(
    z.object({
      line: z.number().int().min(1).max(10_000_000),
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

/**
 * Importa un bloque de filas (≤ 500): agrupa por teléfono y signo → `admin_manual_reserve` (en partes de
 * `max_per_reservation`), hasta `IMPORT_CONCURRENCY` teléfonos a la vez: los grupos por signo y las partes de
 * un mismo teléfono van en serie, así que su contacto nunca se escribe dos veces a la vez (en una rifa por signo
 * también). Luego `admin_mark_paid` de los números con `paid` que quedaron apartados. El panel nunca reemplaza:
 * los ocupados vuelven en `rejected` y se reportan por fila. Solo admin. `last` = último bloque (refresca la tabla).
 * El reporte trae línea, número y motivo de cada fila que no quedó (nunca el teléfono).
 */
export async function importTickets(raffleId: string, rows: ImportRowInput[], last = true): Promise<ImportResult> {
  const ctx = await context(raffleId, ADMIN)
  if ('error' in ctx) return { ok: false, error: ctx.error }
  const parsed = importSchema.safeParse(rows)
  if (!parsed.success) return { ok: false, error: MESSAGES.invalid_input }
  const { raffle, member } = ctx
  const summary = emptySummary()

  // Unidad en paralelo: un teléfono. Sus grupos por signo (en el orden en que aparecen en el bloque) y sus partes
  // van en serie: el contacto nunca se escribe dos veces a la vez.
  type Group = { contact: Contact; sign: number; rows: ImportRowInput[] }
  const byPhone = new Map<string, Map<number, Group>>()
  for (const r of parsed.data) {
    const phone = normalizePhone(r.phone)
    if (!phone) {
      summary.failures.push(...failRows([r], 'Teléfono inválido.'))
      continue
    }
    const signs = byPhone.get(phone) ?? new Map<number, Group>()
    const g = signs.get(r.sign) ?? { contact: { phone, name: r.name, lastName: r.last_name, state: r.state }, sign: r.sign, rows: [] }
    g.rows.push(r)
    signs.set(r.sign, g)
    byPhone.set(phone, signs)
  }

  const size = Math.max(1, raffle.max_per_reservation)
  const results = await mapLimit([...byPhone.values()], IMPORT_CONCURRENCY, async (signs) => {
    const out = { ...emptySummary(), wrote: false, toPay: [] as ImportRowInput[] }
    // Filas aún sin resultado: si algo inesperado lanza, solo esas se reportan como error (las ya apartadas no).
    const pending = new Set([...signs.values()].flatMap((g) => g.rows))
    try {
      for (const g of signs.values()) {
        for (let i = 0; i < g.rows.length; i += size) {
          const part = g.rows.slice(i, i + size)
          const payload = reservePayload(raffle, g.contact, part.map((r) => r.number), g.sign, randomUUID())
          let res: Awaited<ReturnType<typeof rpc>>
          try {
            res = await rpc('admin_manual_reserve', { p_payload: payload })
          } catch (err) {
            logApiError('admin_import_reserve', err)
            out.failures.push(...failRows(part, MESSAGES.internal))
            for (const r of part) pending.delete(r)
            continue
          }
          if (res.error) {
            const code = rpcErrorCode(res.error)
            if (code === 'internal') logApiError('admin_import_reserve', res.error)
            out.failures.push(...failRows(part, message(code)))
            for (const r of part) pending.delete(r)
            continue
          }
          out.wrote = true
          const { reserved, failures } = classifyReserve(part, res.data as ReserveResult)
          out.reserved += reserved.length
          out.failures.push(...failures)
          out.toPay.push(...reserved.filter((r) => r.paid))
          for (const r of part) pending.delete(r)
        }
      }
    } catch (err) {
      logApiError('admin_import_group', err)
      out.failures.push(...failRows([...pending], MESSAGES.internal))
    }
    return out
  })

  let wrote = false
  const toPay: ImportRowInput[] = []
  for (const r of results) {
    mergeSummary(summary, r)
    wrote ||= r.wrote
    toPay.push(...r.toPay)
  }

  for (let i = 0; i < toPay.length; i += 1000) {
    const batch = toPay.slice(i, i + 1000)
    const items: TicketKey[] = batch.map((r) => ({ number: r.number, sign: raffle.is_sign ? r.sign : 0 }))
    const { data, error } = await rpc('admin_mark_paid', { p_raffle_id: raffle.id, p_items: items })
    if (error) {
      const code = rpcErrorCode(error)
      if (code === 'internal') logApiError('admin_import_paid', error)
      summary.failures.push(...failRows(batch, `Quedó apartado, pero no se pudo marcar pagado: ${message(code)}`))
      continue
    }
    summary.paid += Number(data ?? 0)
  }

  summary.failures = sortFailures(summary.failures)
  if (wrote) changed(member.tenantId, last)
  else if (last) refresh()
  return { ok: true, summary }
}
