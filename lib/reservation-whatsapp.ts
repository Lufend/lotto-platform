import 'server-only'
import { formatReservedAt } from '@/lib/domain/dates'
import { formatPhone, waLink } from '@/lib/domain/phone'
import { buildReservationMessage, type ReserveResult } from '@/lib/domain/reservation-message'
import type { PricePackage } from '@/lib/domain/pricing'
import { getPricePackages, getTenantConfig, type TenantConfig } from '@/lib/public-data'
import { createServiceClient } from '@/lib/supabase/service'
import { loadPublicTenant } from '@/lib/tenant'

/**
 * Mensaje de apartado por WhatsApp (sitio público y apartado manual del panel): mismas plantillas y
 * ajustes del cliente. `loadReservationMessageContext` lee lo necesario (en paralelo con la RPC si se
 * quiere) y `reservationWhatsAppUrl` arma el enlace sin más lecturas.
 */
export type ReservationMessageContext = TenantConfig & {
  packages: PricePackage[]
  phoneCountryCode: string
  extraMessage: string
}

export async function loadReservationMessageContext(tenantId: string, raffleId: string): Promise<ReservationMessageContext> {
  const [{ settings, templates }, packages, tenant, extraRow] = await Promise.all([
    getTenantConfig(tenantId),
    getPricePackages(raffleId),
    loadPublicTenant(tenantId),
    createServiceClient().from('raffles').select('extra_message').eq('id', raffleId).eq('tenant_id', tenantId).maybeSingle(),
  ])
  const extraMessage = (extraRow.data as { extra_message: string | null } | null)?.extra_message ?? ''
  return { settings, templates, packages, phoneCountryCode: tenant.phone_country_code, extraMessage }
}

/** Enlace `api.whatsapp.com` con el mensaje de apartado, dirigido a `to` (10 dígitos). */
export function reservationWhatsAppUrl(
  ctx: ReservationMessageContext,
  input: {
    raffle: { name: string; digits: number; is_sign: boolean }
    result: ReserveResult
    fullName: string
    phone: string
    sign: number | null
    paymentsUrl: string
    to: string
    now?: Date
  },
): string {
  const { settings } = ctx
  const timeZone = settings.reservation_date_timezone
  const message = buildReservationMessage({
    template: ctx.templates.reservation,
    raffleName: input.raffle.name,
    digits: input.raffle.digits,
    showFolio: settings.show_folio,
    // include_previous_unpaid=false → el mensaje no lista boletos previos sin pagar.
    result: settings.include_previous_unpaid ? input.result : { ...input.result, previous_unpaid: [] },
    fullName: input.fullName,
    phone: formatPhone(input.phone, settings.phone_format),
    sign: input.raffle.is_sign ? input.sign : null,
    packages: ctx.packages,
    paymentsUrl: input.paymentsUrl,
    extraMessage: ctx.extraMessage,
    // formatReservedAt nunca lanza (zona inválida → CDMX); parseSettings ya filtra zonas inválidas.
    reservedAtLabel: timeZone ? formatReservedAt(input.now ?? new Date(), timeZone) : null,
  })
  return waLink(input.to, ctx.phoneCountryCode, message)
}

/** Base pública del sitio a partir de los headers (Host; si no, `fallbackHost`). */
export function siteOrigin(headers: Headers, fallbackHost: string): string {
  const proto = headers.get('x-forwarded-proto')?.split(',')[0]?.trim()
  const scheme = proto === 'http' || proto === 'https' ? proto : 'https'
  const rawHost = headers.get('host')?.trim()
  const host = rawHost && /^[a-z0-9.\-:[\]]+$/i.test(rawHost) ? rawHost : fallbackHost
  return `${scheme}://${host.toLowerCase()}`
}
