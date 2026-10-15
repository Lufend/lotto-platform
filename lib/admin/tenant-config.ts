import 'server-only'
import { headers } from 'next/headers'
import { createServerSupabase } from '@/lib/supabase/server'
import { getPricePackages, listPublicRaffles, pickCurrentRaffle } from '@/lib/public-data'
import { parseSettings, type TenantSettings } from '@/lib/tenant-settings'
import { siteOrigin } from '@/lib/reservation-whatsapp'
import { DEFAULT_BRAND } from '@/lib/theme'
import type { PricePackage } from '@/lib/domain/pricing'
import type { TemplatesInput } from '@/lib/admin/schemas'

/** Fila editable de `tenants` para las páginas de Configuración (valores actuales, ya normalizados). */
export type TenantEditable = {
  id: string
  name: string
  logo_url: string | null
  brand_color: string
  invert_color: boolean
  phone_country_code: string
  primary_phone: string | null
  facebook_id: string | null
  instagram_id: string | null
  whatsapp_channel_url: string | null
  payment_warning_text: string | null
  faq: { q: string; a: string }[]
  privacy_notice_html: string | null
  allowed_states: string[]
  settings: TenantSettings
  templates: TemplatesInput
}

const COLUMNS =
  'id, name, logo_url, brand_color, invert_color, phone_country_code, primary_phone, facebook_id, instagram_id, whatsapp_channel_url, payment_warning_text, faq, privacy_notice_html, allowed_states, settings, templates'

/**
 * Lee el cliente con el cliente de sesión (RLS: admin de su cliente o superadmin). Settings con
 * defaults (lectura tolerante); plantillas solo con claves conocidas de texto.
 */
export async function loadTenantEditable(tenantId: string): Promise<TenantEditable> {
  const supabase = await createServerSupabase()
  const { data, error } = await supabase.from('tenants').select(COLUMNS).eq('id', tenantId).maybeSingle()
  if (error || !data) throw new Error(`No se pudo leer la configuración: ${error?.code ?? 'sin fila'}`)
  const row = data as Record<string, unknown>
  const tpl = (row.templates ?? {}) as Record<string, unknown>
  const templates: TemplatesInput = {}
  for (const k of ['reservation', 'payment_confirmed', 'reminder'] as const) {
    if (typeof tpl[k] === 'string') templates[k] = tpl[k]
  }
  const faq = Array.isArray(row.faq)
    ? (row.faq as unknown[]).flatMap((f) =>
        f && typeof f === 'object' && typeof (f as { q?: unknown }).q === 'string' && typeof (f as { a?: unknown }).a === 'string'
          ? [{ q: (f as { q: string }).q, a: (f as { a: string }).a }]
          : [],
      )
    : []
  const str = (k: string) => (typeof row[k] === 'string' ? (row[k] as string) : null)
  return {
    id: tenantId,
    name: str('name') ?? '',
    logo_url: str('logo_url'),
    brand_color: str('brand_color') ?? DEFAULT_BRAND,
    invert_color: row.invert_color === true,
    phone_country_code: str('phone_country_code') ?? '52',
    primary_phone: str('primary_phone'),
    facebook_id: str('facebook_id'),
    instagram_id: str('instagram_id'),
    whatsapp_channel_url: str('whatsapp_channel_url'),
    payment_warning_text: str('payment_warning_text'),
    faq,
    privacy_notice_html: str('privacy_notice_html'),
    allowed_states: Array.isArray(row.allowed_states) ? (row.allowed_states as string[]) : [],
    settings: parseSettingsSafe(row.settings),
    templates,
  }
}

function parseSettingsSafe(json: unknown): TenantSettings {
  try {
    return parseSettings(json)
  } catch {
    // Un valor guardado fuera de rango no impide abrir el panel: se muestran los defaults.
    return parseSettings({})
  }
}

/** Datos de ejemplo para la vista previa de mensajes: rifa vigente del cliente o una genérica. */
export type MessageSample = {
  raffleName: string
  digits: number
  packages: PricePackage[]
  paymentsUrl: string
}

export async function loadMessageSample(tenantId: string): Promise<MessageSample> {
  const h = await headers()
  const paymentsUrl = `${siteOrigin(h, 'localhost')}/pagos`
  const raffle = pickCurrentRaffle(await listPublicRaffles(tenantId))
  if (!raffle) {
    return { raffleName: 'GRAN RIFA', digits: 4, packages: [{ qty: 1, total: 50 }, { qty: 5, total: 230 }], paymentsUrl }
  }
  const packages = await getPricePackages(raffle.id)
  return { raffleName: raffle.name, digits: raffle.digits, packages: packages.slice(0, 4), paymentsUrl }
}
