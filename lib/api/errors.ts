export type RpcErrorCode =
  | 'closed' | 'blocked' | 'invalid_input' | 'rate_limited' | 'not_found'
  | 'no_reserved_tickets' | 'file_too_large' | 'unsupported_type' | 'internal'

export const MESSAGES: Record<RpcErrorCode, string> = {
  closed: 'Esta rifa ya está cerrada.',
  blocked: 'No es posible apartar con este número, contáctanos.',
  rate_limited: 'Demasiados intentos, espera un minuto.',
  invalid_input: 'Revisa los datos e intenta de nuevo.',
  not_found: 'No encontramos la rifa.',
  no_reserved_tickets: 'No tienes boletos apartados en esta rifa.',
  file_too_large: 'El archivo es muy grande (máx 10 MB).',
  unsupported_type: 'Sube una imagen (JPG, PNG, WEBP) o PDF.',
  internal: 'Ocurrió un error, intenta de nuevo.',
}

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
