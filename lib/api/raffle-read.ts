import 'server-only'
import { createServiceClient } from '@/lib/supabase/service'
import { rpcErrorCode } from '@/lib/api/errors'
import { fail, json, parseSign, resolveRaffle } from '@/lib/api/read-common'

export async function handleBitmap(req: Request, raffleId: string): Promise<Response> {
  const r = await resolveRaffle(req, raffleId)
  if (r instanceof Response) return r
  const sign = parseSign(new URL(req.url), r.raffle)
  if (sign === null) return fail('invalid_input')
  const { data, error } = await createServiceClient().rpc('get_taken_bitmap', { p_raffle_id: raffleId, p_sign: sign })
  if (error) return fail(rpcErrorCode(error))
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
  const { data, error } = await createServiceClient().rpc('search_numbers', {
    p_raffle_id: raffleId, p_mode: mode, p_query: q, p_sign: sign,
  })
  if (error) return fail(rpcErrorCode(error))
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
  const { data, error } = await createServiceClient().rpc('random_available', {
    p_raffle_id: raffleId, p_count: count, p_sign: sign,
  })
  if (error) return fail(rpcErrorCode(error))
  return json({ numbers: data ?? [] })
}
