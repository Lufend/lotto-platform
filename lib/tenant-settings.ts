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
