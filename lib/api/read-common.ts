import 'server-only'
import { errorResponse, logApiError, rpcErrorCode, type RpcErrorCode } from '@/lib/api/errors'
import { getPublicRaffleById, type PublicRaffle } from '@/lib/public-data'
import { tenantIdFrom } from '@/lib/request'
import { createPublicClient } from '@/lib/supabase/server'

export const NO_STORE = { 'Cache-Control': 'no-store' }

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE })
}

export function fail(code: RpcErrorCode): Response {
  const res = errorResponse(code)
  res.headers.set('Cache-Control', 'no-store')
  return res
}

/** Error de RPC → respuesta; los no mapeados (internal) se registran con `logApiError`. */
export function failRpc(name: string, error: { code?: string; message?: string }): Response {
  const code = rpcErrorCode(error)
  if (code === 'internal') logApiError(name, error)
  return fail(code)
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Verifica tenant + que la rifa pertenezca a él. Devuelve la rifa o una Response de error. */
export async function resolveRaffle(req: Request, raffleId: string): Promise<{ tenantId: string; raffle: PublicRaffle } | Response> {
  const tenantId = tenantIdFrom(req)
  if (!tenantId || !UUID.test(tenantId) || !UUID.test(raffleId)) return fail('not_found')
  let raffle: PublicRaffle | null
  try {
    raffle = await getPublicRaffleById(tenantId, raffleId)
  } catch (err) {
    logApiError('resolve-raffle', err)
    return fail('internal')
  }
  if (!raffle) return fail('not_found')
  return { tenantId, raffle }
}

/** Verifica que el tenant exista y esté activo. */
export async function resolveTenantId(req: Request): Promise<string | Response> {
  const tenantId = tenantIdFrom(req)
  if (!tenantId || !UUID.test(tenantId)) return fail('not_found')
  const { data, error } = await createPublicClient().from('public_tenant').select('id').eq('id', tenantId).maybeSingle()
  if (error) {
    logApiError('resolve-tenant', error)
    return fail('internal')
  }
  return data ? tenantId : fail('not_found')
}

/** sign: entero 0–12; rifas con firma exigen 1–12, el resto solo 0. null = inválido. */
export function parseSign(url: URL, raffle: PublicRaffle): number | null {
  const raw = url.searchParams.get('sign')
  let sign = 0
  if (raw !== null && raw !== '') {
    if (!/^\d+$/.test(raw)) return null
    sign = Number(raw)
    if (sign > 12) return null
  }
  if (raffle.is_sign) return sign >= 1 ? sign : null
  return sign === 0 ? sign : null
}
