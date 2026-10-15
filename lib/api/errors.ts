import { MESSAGES, type RpcErrorCode } from '@/lib/domain/messages'

export { MESSAGES, type RpcErrorCode }

const STATUS: Record<RpcErrorCode, number> = {
  invalid_input: 400, blocked: 403, not_found: 404, closed: 409, file_too_large: 413,
  unsupported_type: 415, no_reserved_tickets: 422, rate_limited: 429, internal: 500,
}

const KNOWN = new Set<string>(Object.keys(MESSAGES).filter((k) => k !== 'internal'))

export function rpcErrorCode(err: { message?: string } | null): RpcErrorCode {
  const msg = typeof err?.message === 'string' ? err.message.trim() : ''
  return KNOWN.has(msg) ? (msg as RpcErrorCode) : 'internal'
}

export function errorResponse(code: RpcErrorCode): Response {
  return Response.json({ error: code, message: MESSAGES[code] }, { status: STATUS[code] })
}
