/** Códigos de error de la API pública y del panel, y su texto para el usuario (usable en cliente y servidor). */
export type RpcErrorCode =
  | 'closed' | 'blocked' | 'invalid_input' | 'rate_limited' | 'not_found'
  | 'no_reserved_tickets' | 'file_too_large' | 'unsupported_type' | 'internal'
  // Panel (RPC admin_*).
  | 'forbidden' | 'raffle_has_tickets' | 'ticket_paid' | 'tenant_suspended'

export const MESSAGES: Record<RpcErrorCode, string> = {
  closed: 'Esta rifa ya está cerrada.',
  blocked: 'No es posible apartar con este número, contáctanos.',
  rate_limited: 'Demasiados intentos, espera un minuto.',
  invalid_input: 'Revisa los datos e intenta de nuevo.',
  not_found: 'No encontramos la rifa.',
  no_reserved_tickets: 'No tienes boletos apartados en esta rifa.',
  file_too_large: 'El archivo es muy grande (máx 4 MB).',
  unsupported_type: 'Sube una imagen (JPG, PNG, WEBP) o PDF.',
  internal: 'Ocurrió un error, intenta de nuevo.',
  forbidden: 'No tienes permiso para hacer esto.',
  raffle_has_tickets: 'No se puede cambiar: la rifa ya tiene boletos.',
  ticket_paid: 'Hay boletos pagados en la selección; no se pueden liberar.',
  tenant_suspended: 'Este sitio está suspendido',
}
