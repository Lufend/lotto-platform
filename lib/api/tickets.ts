import 'server-only'
import { createServiceClient } from '@/lib/supabase/service'
import { rpcErrorCode } from '@/lib/api/errors'
import { fail, json, resolveRaffle } from '@/lib/api/read-common'
import { clientIp } from '@/lib/request'

export async function handleTickets(req: Request): Promise<Response> {
  const params = new URL(req.url).searchParams
  const raffleId = params.get('raffleId') ?? ''
  const r = await resolveRaffle(req, raffleId)
  if (r instanceof Response) return r
  const q = (params.get('q') ?? '').trim()
  const rawCursor = params.get('cursor')
  if (!q || q.length > 50 || (rawCursor !== null && rawCursor !== '' && !/^\d+$/.test(rawCursor))) return fail('invalid_input')
  const cursor = rawCursor ? Number(rawCursor) : null
  const { data, error } = await createServiceClient().rpc('lookup_tickets', {
    p_tenant_id: r.tenantId, p_raffle_id: raffleId, p_query: q, p_cursor: cursor, p_client_ip: clientIp(req),
  })
  if (error) return fail(rpcErrorCode(error))
  return json(data)
}
