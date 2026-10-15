import 'server-only'
import { createServiceClient } from '@/lib/supabase/service'
import { fail, failRpc, json, resolveRaffle } from '@/lib/api/read-common'
import { clientIp } from '@/lib/request'

/** POST /api/tickets — body JSON `{ raffleId, q, cursor? }` (q puede ser un teléfono: nunca en la URL). */
export async function handleTickets(req: Request): Promise<Response> {
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return fail('invalid_input')
  }
  const b = (typeof body === 'object' && body !== null ? body : {}) as { raffleId?: unknown; q?: unknown; cursor?: unknown }
  const raffleId = typeof b.raffleId === 'string' ? b.raffleId : ''
  const r = await resolveRaffle(req, raffleId)
  if (r instanceof Response) return r
  const q = typeof b.q === 'string' ? b.q.trim() : ''
  const rawCursor = b.cursor
  const cursorOk =
    rawCursor === undefined || rawCursor === null || rawCursor === '' ||
    (typeof rawCursor === 'number' && Number.isSafeInteger(rawCursor) && rawCursor >= 0) ||
    (typeof rawCursor === 'string' && /^\d+$/.test(rawCursor))
  const cursor = !cursorOk || rawCursor === undefined || rawCursor === null || rawCursor === '' ? null : Number(rawCursor)
  // p_cursor es int4 en la RPC.
  if (!q || q.length > 50 || !cursorOk || (cursor !== null && cursor > 2_147_483_647)) return fail('invalid_input')
  const { data, error } = await createServiceClient().rpc('lookup_tickets', {
    p_tenant_id: r.tenantId, p_raffle_id: raffleId, p_query: q, p_cursor: cursor, p_client_ip: clientIp(req),
  })
  if (error) return failRpc('tickets', error)
  return json(data)
}
