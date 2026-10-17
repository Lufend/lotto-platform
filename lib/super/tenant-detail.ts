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

/**
 * `ok: true` con `warning`: la acción se guardó pero un paso externo falló (p. ej. Vercel); la vista lo
 * muestra como aviso, no como éxito. `domain`: el dominio tal como quedó guardado (normalizado).
 */
export type TenantDetailResult =
  | { ok: true; message?: string; warning?: string; domain?: string; dns?: DnsRow[] }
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

type VercelStatus = { status: 'added' | 'exists' | 'skipped' | 'error'; message?: string }

const why = (v: VercelStatus) => (v.message ?? 'sin detalle').trim().replace(/\.+$/, '')

/**
 * Texto tras agregar un dominio (ya guardado en la base) según el resultado de Vercel. Un `error` de Vercel
 * (del dominio o de su variante `www.`) es un aviso (`warning`), nunca un éxito.
 */
export function addDomainOutcome(
  domain: string,
  vercel: VercelStatus,
  www: ({ domain: string } & VercelStatus) | null = null,
): { message: string } | { warning: string } {
  const cache = `${CACHE_NOTE.charAt(0).toUpperCase()}${CACHE_NOTE.slice(1)}.`
  if (vercel.status === 'error') {
    return { warning: `Dominio ${domain} agregado, pero Vercel respondió con error: ${why(vercel)}. Reintenta la verificación.` }
  }
  if (www?.status === 'error') {
    return {
      warning: `Dominio ${domain} agregado en Vercel, pero ${www.domain} no: ${why(www)}. Agrégalo a mano en Vercel (redirigir a ${domain}).`,
    }
  }
  const vercelText =
    vercel.status === 'skipped'
      ? 'Vercel no está configurado en este entorno: agrégalo a mano en Vercel → Settings → Domains.'
      : www
        ? `Agregado en Vercel, también ${www.domain} (redirige a ${domain}).`
        : 'Agregado en Vercel.'
  return { message: `Dominio ${domain} agregado. ${vercelText} ${cache}` }
}

/** Dirección del sitio del cliente (http + puerto en `*.localhost`, como `tenantAcceptUrl`). */
export function tenantSiteUrl(domain: string, requestHost: string): string {
  const local = domain === 'localhost' || domain.endsWith('.localhost')
  const port = local ? (/:([0-9]{1,5})$/.exec(requestHost.trim())?.[1] ?? null) : null
  return `${local ? 'http' : 'https'}://${domain}${port ? `:${port}` : ''}/`
}
