import { z } from 'zod'
import { isSupportedTimeZone } from '@/lib/domain/dates'

/** Flags tipados de `tenants.settings` (spec §3.2). Compartido entre panel y servidor. */
export const tenantSettingsSchema = z.object({
  show_verified_badge: z.boolean().default(true),
  rotate_phones_in_payments: z.boolean().default(true),
  phone_format: z.enum(['north', 'center']).default('north'),
  show_whatsapp_in_payments: z.boolean().default(true),
  show_folio: z.boolean().default(false),
  after_reserve: z.enum(['whatsapp', 'thank_you', 'ticket']).default('whatsapp'),
  // Zona inválida guardada → null (no se lanza: son datos de cliente ya almacenados).
  reservation_date_timezone: z
    .string()
    .nullable()
    .default(null)
    .catch(null)
    .transform((tz) => (tz && isSupportedTimeZone(tz) ? tz : null)),
  unpaid_label: z.string().default('NO PAGADO'),
  include_previous_unpaid: z.boolean().default(true),
  proof_upload_enabled: z.boolean().default(true),
  hide_reservation_date_on_ticket: z.boolean().default(false),
  source_aliases_enabled: z.boolean().default(false),
  show_opportunities_in_machine: z.boolean().default(false),
  roulette_public: z.boolean().default(false),
  replace_taken_numbers: z.boolean().default(true),
})

export type TenantSettings = z.infer<typeof tenantSettingsSchema>

/** Valida `json` (p. ej. tenants.settings) y aplica defaults; lanza si es inválido. */
export function parseSettings(json: unknown): TenantSettings {
  return tenantSettingsSchema.parse(json ?? {})
}

/** Zonas que ofrece el panel para la fecha de apartado (todas existen en `pg_timezone_names`). */
export const TIME_ZONE_OPTIONS: readonly { value: string; label: string }[] = [
  { value: 'America/Mexico_City', label: 'Centro (CDMX)' },
  { value: 'America/Monterrey', label: 'Nuevo León' },
  { value: 'America/Chihuahua', label: 'Chihuahua' },
  { value: 'America/Hermosillo', label: 'Sonora' },
  { value: 'America/Mazatlan', label: 'Sinaloa' },
  { value: 'America/Tijuana', label: 'Baja California' },
  { value: 'America/Cancun', label: 'Quintana Roo' },
]

/**
 * Zona válida para guardar: nombre IANA exacto (con mayúsculas canónicas) que acepta `Intl`.
 * `Intl` no distingue mayúsculas pero `pg_timezone_names` sí; 'constructor' y demás claves del
 * prototipo no pasan (no hay búsquedas en objetos).
 */
export function isWritableTimeZone(tz: string): boolean {
  if (!/^[A-Za-z]+(?:\/[A-Za-z0-9_+-]+)*$/.test(tz)) return false
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: tz }).resolvedOptions().timeZone === tz
  } catch {
    return false
  }
}

/**
 * Esquema ESTRICTO para guardar `tenants.settings` desde el panel: todas las claves obligatorias
 * (la RPC reemplaza el objeto completo), sin claves extra y sin defaults silenciosos. La lectura
 * sigue siendo tolerante con `parseSettings`.
 */
export const tenantSettingsWriteSchema = z.strictObject({
  show_verified_badge: z.boolean(),
  rotate_phones_in_payments: z.boolean(),
  phone_format: z.enum(['north', 'center'], { error: 'Formato de teléfono no válido.' }),
  show_whatsapp_in_payments: z.boolean(),
  show_folio: z.boolean(),
  after_reserve: z.enum(['whatsapp', 'thank_you', 'ticket'], { error: 'Elige qué pasa después de apartar.' }),
  reservation_date_timezone: z
    .string()
    .refine(isWritableTimeZone, 'Zona horaria no válida.')
    .nullable(),
  unpaid_label: z.string().max(60, 'Etiqueta de no pagado: máximo 60 caracteres.'),
  include_previous_unpaid: z.boolean(),
  proof_upload_enabled: z.boolean(),
  hide_reservation_date_on_ticket: z.boolean(),
  source_aliases_enabled: z.boolean(),
  show_opportunities_in_machine: z.boolean(),
  roulette_public: z.boolean(),
  replace_taken_numbers: z.boolean(),
}) satisfies z.ZodType<TenantSettings>
