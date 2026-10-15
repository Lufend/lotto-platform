import 'server-only'
import { z } from 'zod'
import { logApiError } from '@/lib/api/errors'
import { fail, failRpc, json, resolveRaffle } from '@/lib/api/read-common'
import { normalizePhone } from '@/lib/domain/phone'
import type { ReserveResult } from '@/lib/domain/reservation-message'
import type { PublicRaffle } from '@/lib/public-data'
import { loadReservationMessageContext, reservationWhatsAppUrl, siteOrigin } from '@/lib/reservation-whatsapp'
import { clientIp, tenantIdFrom } from '@/lib/request'
import { createServiceClient } from '@/lib/supabase/service'
import type { TenantSettings } from '@/lib/tenant-settings'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const BodySchema = z.object({
  raffleId: z.string(),
  phone: z.string().max(40),
  name: z.string().trim().min(1).max(60),
  lastName: z.string().trim().min(1).max(60),
  state: z.string().trim().min(1).max(100),
  // El máximo por apartado (raffle.max_per_reservation) lo valida la RPC.
  numbers: z.array(z.number().int().nonnegative()).min(1),
  sign: z.number().int().min(0).max(12).nullable(),
  source: z.enum(['t', 'f', 'n', 'v']).nullable(),
  idempotencyKey: z.uuid(),
})

export type ReserveBody = z.infer<typeof BodySchema>
export type ReserveNext = { kind: 'whatsapp'; url: string } | { kind: 'redirect'; url: string } | null

const RETRYABLE = new Set(['40P01', '40001'])

function nextStep(input: {
  raffle: PublicRaffle
  settings: TenantSettings
  first: number
  folio: string
  waUrl: () => string
}): NonNullable<ReserveNext> {
  const { raffle, settings } = input
  const ticketUrl = `/${raffle.code}-boleto?n=${input.first}`
  if (raffle.is_free && !raffle.free_redirect_whatsapp) return { kind: 'redirect', url: ticketUrl }
  switch (settings.after_reserve) {
    case 'thank_you':
      return { kind: 'redirect', url: `/${raffle.code}-gracias?folio=${encodeURIComponent(input.folio)}` }
    case 'ticket':
      return { kind: 'redirect', url: ticketUrl }
    default:
      return { kind: 'whatsapp', url: input.waUrl() }
  }
}

/** POST /api/reserve — aparta boletos vía `reserve_tickets` y arma el siguiente paso. */
export async function handleReserve(req: Request): Promise<Response> {
  const headerTenant = tenantIdFrom(req)
  if (!headerTenant || !UUID.test(headerTenant)) return fail('not_found')

  let raw: unknown
  try {
    raw = await req.json()
  } catch {
    return fail('invalid_input')
  }
  const parsed = BodySchema.safeParse(raw)
  if (!parsed.success) return fail('invalid_input')
  const body = parsed.data
  const phone = normalizePhone(body.phone)
  if (!phone) return fail('invalid_input')

  let resolved: Awaited<ReturnType<typeof resolveRaffle>>
  try {
    resolved = await resolveRaffle(req, body.raffleId)
  } catch (err) {
    logApiError('reserve', err)
    return fail('internal')
  }
  if (resolved instanceof Response) return resolved
  const { tenantId, raffle } = resolved

  const name = body.name.toLocaleUpperCase('es-MX')
  const lastName = body.lastName.toLocaleUpperCase('es-MX')
  const payload = {
    tenant_id: tenantId,
    raffle_id: raffle.id,
    phone,
    name,
    last_name: lastName,
    state: body.state,
    numbers: body.numbers,
    sign: body.sign,
    source: body.source,
    idempotency_key: body.idempotencyKey,
  }

  // Lecturas para armar el mensaje, en paralelo con la RPC.
  const extras = loadReservationMessageContext(tenantId, raffle.id)
  extras.catch(() => {}) // evita rechazo no manejado si la RPC falla primero

  const db = createServiceClient()
  const call = () => db.rpc('reserve_tickets', { p_payload: payload, p_client_ip: clientIp(req) })
  let { data, error } = await call()
  if (error && RETRYABLE.has(String(error.code))) ({ data, error } = await call())
  if (error) return failRpc('reserve', error)
  const result = data as ReserveResult
  // Nada apartado (todo rechazado): sin folio ni siguiente paso; la UI muestra los rechazados.
  const first = result.ok[0] ?? result.replaced[0]?.replacement
  if (first === undefined || result.folio === null) return json({ result, next: null })
  const folio = result.folio

  let ctx: Awaited<typeof extras>
  try {
    ctx = await extras
  } catch (err) {
    logApiError('reserve', err)
    return fail('internal')
  }

  const next = nextStep({
    raffle,
    settings: ctx.settings,
    first,
    folio,
    waUrl: () =>
      reservationWhatsAppUrl(ctx, {
        raffle,
        result,
        fullName: `${name} ${lastName}`,
        phone,
        sign: body.sign,
        paymentsUrl: `${siteOrigin(req.headers, new URL(req.url).host)}/pagos`,
        to: result.seller_phone,
      }),
  })
  return json({ result, next })
}
