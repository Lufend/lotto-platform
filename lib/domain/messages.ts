/** Códigos de error de la API pública y su texto para el usuario (usable en cliente y servidor). */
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
