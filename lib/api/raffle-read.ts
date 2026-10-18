import 'server-only'
import { createServiceClient } from '@/lib/supabase/service'
import { fail, failRpc, json, parseSign, resolveRaffle } from '@/lib/api/read-common'
import { logApiError } from '@/lib/api/errors'
import { getTenantConfig } from '@/lib/public-data'
import { parseDraws } from '@/lib/domain/roulette'
import { clientIp } from '@/lib/request'

// Límites (RPC `*_limited`): el sondeo (bitmap y ruleta) usa `read:poll:<ip>:<rifa>` 600/min (migración 0032);
// búsqueda y azar, las que sirven para raspar, `read:ip:<ip>` 120/min (0026).

export async function handleBitmap(req: Request, raffleId: string): Promise<Response> {
  const r = await resolveRaffle(req, raffleId)
  if (r instanceof Response) return r
  const sign = parseSign(new URL(req.url), r.raffle)
  if (sign === null) return fail('invalid_input')
  const { data, error } = await createServiceClient().rpc('get_taken_bitmap_limited', {
    p_raffle_id: raffleId, p_sign: sign, p_client_ip: clientIp(req),
  })
  if (error) return failRpc('bitmap', error)
  const { total_tickets: total, start_from: startFrom, digits } = r.raffle
  return json({ raffleId, total, startFrom, digits, sign, bitmap: data })
}

export async function handleSearch(req: Request, raffleId: string): Promise<Response> {
  const r = await resolveRaffle(req, raffleId)
  if (r instanceof Response) return r
  const url = new URL(req.url)
  const sign = parseSign(url, r.raffle)
  const mode = url.searchParams.get('mode')
  const q = url.searchParams.get('q') ?? ''
  if (sign === null || (mode !== 'exact' && mode !== 'contains') || !/^\d+$/.test(q) || q.length > 20) return fail('invalid_input')
  const { data, error } = await createServiceClient().rpc('search_numbers_limited', {
    p_raffle_id: raffleId, p_mode: mode, p_query: q, p_sign: sign, p_client_ip: clientIp(req),
  })
  if (error) return failRpc('search', error)
  return json({ numbers: data ?? [] })
}

export async function handleRandom(req: Request, raffleId: string): Promise<Response> {
  const r = await resolveRaffle(req, raffleId)
  if (r instanceof Response) return r
  const url = new URL(req.url)
  const sign = parseSign(url, r.raffle)
  const rawCount = url.searchParams.get('count') ?? ''
  const count = /^\d+$/.test(rawCount) ? Number(rawCount) : NaN
  if (sign === null || !(count >= 1 && count <= 1000)) return fail('invalid_input')
  const { data, error } = await createServiceClient().rpc('random_available_limited', {
    p_raffle_id: raffleId, p_count: count, p_sign: sign, p_client_ip: clientIp(req),
  })
  if (error) return failRpc('random', error)
  return json({ numbers: data ?? [] })
}

/**
 * Últimos giros de la ruleta (sin teléfono ni nombre completo). Solo si el cliente tiene la ruleta
 * pública y la rifa está activa (como el selector de /ruleta); si no, 404. Solo lectura: el público no puede girar.
 */
export async function handleRoulette(req: Request, raffleId: string): Promise<Response> {
  const r = await resolveRaffle(req, raffleId)
  if (r instanceof Response) return r
  let isPublic: boolean
  try {
    isPublic = (await getTenantConfig(r.tenantId)).settings.roulette_public
  } catch (err) {
    logApiError('roulette', err)
    return fail('internal')
  }
  if (!isPublic || !r.raffle.is_active) return fail('not_found')
  const { data, error } = await createServiceClient().rpc('public_roulette_draws_limited', {
    p_raffle_id: raffleId, p_limit: 20, p_client_ip: clientIp(req),
  })
  if (error) return failRpc('roulette', error)
  return json({ draws: parseDraws(data) })
}
