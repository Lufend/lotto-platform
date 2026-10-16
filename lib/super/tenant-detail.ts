/**
 * Detalle de cliente de la plataforma: textos, tipos y validación (puro: servidor y cliente). No importa
 * `lib/tenant` (tiene `use cache`): lo usa un Client Component. El dominio se valida con `domainInputSchema`
 * de `lib/super/tenant-form`.
 */
import { z } from 'zod'

export const TENANT_STATUS_LABEL: Record<'active' | 'suspended', string> = { active: 'Activo', suspended: 'Suspendido' }

/** Aviso tras suspender/activar o cambiar dominios: la caché del resolver de dominios dura 60 s. */
export const CACHE_NOTE = 'el sitio puede tardar hasta 60 s en reflejarlo'

export type DnsRow = { type: string; name: string; value: string }

export type TenantDetailResult =
  | { ok: true; message?: string; dns?: DnsRow[] }
  | { ok: false; error: string; fieldErrors?: Record<string, string>; dns?: DnsRow[] }

export const memberEmailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email())

/** `super_add_domain`: invalid_input DETAIL 'domain'. */
export const DOMAIN_FIELD_ERRORS: Record<string, string> = {
  domain: 'Ese dominio ya está registrado o no es válido.',
}

/** `super_remove_domain`: invalid_input DETAIL 'domain' (es el único) / 'primary' (es el principal). */
export const REMOVE_DOMAIN_ERRORS: Record<string, string> = {
  domain: 'No se puede quitar el único dominio del cliente.',
  primary: 'No se puede quitar el dominio principal: primero marca otro como principal.',
}

/** Dirección del sitio del cliente (http + puerto en `*.localhost`, como `tenantAcceptUrl`). */
export function tenantSiteUrl(domain: string, requestHost: string): string {
  const local = domain === 'localhost' || domain.endsWith('.localhost')
  const port = local ? (/:([0-9]{1,5})$/.exec(requestHost.trim())?.[1] ?? null) : null
  return `${local ? 'http' : 'https'}://${domain}${port ? `:${port}` : ''}/`
}
