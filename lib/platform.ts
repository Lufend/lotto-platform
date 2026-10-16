/**
 * Datos públicos de la plataforma (landing y área `/super`). Opcionales por entorno:
 * `PLATFORM_NAME` (nombre visible) y `PLATFORM_CONTACT_EMAIL` (contacto en la landing).
 * Se leen en el servidor; no son secretos.
 */
export const DEFAULT_PLATFORM_NAME = 'Rifas en Línea'

export function platformName(): string {
  return process.env.PLATFORM_NAME?.trim() || DEFAULT_PLATFORM_NAME
}

/** Correo de contacto si es válido; null si falta (la landing muestra solo el texto general). */
export function platformContactEmail(): string | null {
  const v = process.env.PLATFORM_CONTACT_EMAIL?.trim() ?? ''
  return /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(v) ? v : null
}
