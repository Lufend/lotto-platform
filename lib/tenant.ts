import { cache } from 'react'
import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { cacheLife, cacheTag } from 'next/cache'

/** Header de request que el proxy inyecta con el id del cliente resuelto. */
export const TENANT_HEADER = 'x-tenant-id'

export type TenantLookup =
  | { kind: 'platform' }
  | { kind: 'slug'; slug: string }
  | { kind: 'domain'; domain: string }

/** Campos públicos de presentación del cliente (vista `public_tenant`). */
export type PublicTenant = {
  id: string
  slug: string
  name: string
  logo_url: string | null
  brand_color: string | null
  invert_color: boolean
  phone_country_code: string
  primary_phone: string | null
  facebook_id: string | null
  instagram_id: string | null
  whatsapp_channel_url: string | null
  payment_warning_text: string | null
  privacy_notice_html: string | null
  faq: { q: string; a: string }[]
  allowed_states: string[]
}

/** Minúsculas, sin puerto, sin `www.` inicial y sin punto final. */
export function normalizeHost(host: string): string {
  let h = host.trim().toLowerCase()
  h = h.replace(/:\d+$/, '')
  h = h.replace(/\.$/, '')
  if (h.startsWith('www.')) h = h.slice(4)
  return h
}

const DOMAIN_LABELS = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/

/**
 * Dominio capturado en la plataforma → forma guardada en `tenant_domains` (la que busca el proxy con
 * `normalizeHost`), o null si no es un nombre de host válido (ASCII; IDN en punycode). Quita esquema y
 * ruta/consulta y luego aplica `normalizeHost`. Idéntica a `normalize_domain` en SQL (0024).
 */
export function normalizeDomainInput(input: string): string | null {
  if (/[^\x00-\x7f]/.test(input)) return null
  let h = input.trim().toLowerCase()
  h = h.replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
  // `[\s\S]` y no `.`: en SQL (ARE) `.` también cruza saltos de línea.
  h = h.replace(/[/?#][\s\S]*$/, '')
  h = normalizeHost(h)
  return h.length <= 253 && DOMAIN_LABELS.test(h) ? h : null
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * Host con el que se resuelve el cliente. Normalmente el header `Host`; pero si es la dirección
 * propia del servidor (loopback) se usa `X-Forwarded-Host`: es el caso de la petición interna con
 * la que Next renderiza el destino de un `redirect()` en una Server Action (va a
 * `http://localhost:<puerto>` y reenvía los headers originales). No abre nada nuevo: el host
 * reenviado pasa por la misma resolución dominio→cliente que un `Host` cualquiera.
 */
export function requestHost(host: string, forwardedHost: string | null): string {
  if (!LOCAL_HOSTS.has(normalizeHost(host))) return host
  const forwarded = forwardedHost?.split(',')[0]?.trim()
  return forwarded ? forwarded : host
}

/**
 * Reglas de host de desarrollo (`<slug>.localhost`, `localhost?tenant=`): activas fuera de
 * producción o con `ALLOW_DEV_TENANT_HOSTS=true`. En producción saltarían el mapeo dominio→cliente.
 */
export function devTenantHostsEnabled(): boolean {
  return process.env.NODE_ENV !== 'production' || process.env.ALLOW_DEV_TENANT_HOSTS === 'true'
}

/** Ruta de desarrollo (la atiende `proxy.ts`) que vacía la caché en memoria del resolver de clientes. */
export const DEV_RESOLVER_CACHE_PATH = '/__dev/tenant-cache'

/**
 * `POST /__dev/tenant-cache` permitido: solo fuera de producción (`NODE_ENV`), con las reglas de host de
 * desarrollo activas y desde un host local (`localhost`, `*.localhost`, loopback). En producción nunca:
 * ni `ALLOW_DEV_TENANT_HOSTS` la habilita. Solo vacía la caché del resolver (E2E: no esperar los 60 s).
 */
export function devResolverCacheClearAllowed(method: string, host: string): boolean {
  if (process.env.NODE_ENV === 'production' || !devTenantHostsEnabled()) return false
  if (method !== 'POST') return false
  const h = normalizeHost(host)
  return LOCAL_HOSTS.has(h) || h.endsWith('.localhost')
}

/**
 * Decide cómo buscar el cliente para un Host (spec §2.1), en este orden:
 * `platformDomain` → plataforma; `<slug>.localhost` → slug; `localhost?tenant=<slug>` → slug;
 * cualquier otro → dominio normalizado. Las reglas de slug solo aplican si
 * `devTenantHostsEnabled()`; si no, esos hosts se buscan como dominio normal.
 */
export function hostToLookup(host: string, search: URLSearchParams, platformDomain: string): TenantLookup {
  const h = normalizeHost(host)
  if (platformDomain && h === normalizeHost(platformDomain)) return { kind: 'platform' }
  if (!devTenantHostsEnabled()) return { kind: 'domain', domain: h }
  if (h.endsWith('.localhost')) {
    const slug = h.slice(0, -'.localhost'.length)
    if (slug && !slug.includes('.')) return { kind: 'slug', slug }
  }
  if (LOCAL_HOSTS.has(h)) {
    const slug = search.get('tenant')?.trim().toLowerCase()
    if (slug) return { kind: 'slug', slug }
  }
  return { kind: 'domain', domain: h }
}

/**
 * Campos públicos del cliente por id, desde `public_tenant` (clave anon). Cacheado con
 * `use cache` (perfil `minutes`, tag `tenant:<id>` para invalidarlo desde el panel).
 * Lanza si no existe o no está activo.
 */
export async function loadPublicTenant(id: string): Promise<PublicTenant> {
  'use cache'
  cacheLife('minutes')
  cacheTag(`tenant:${id}`)
  const { createPublicClient } = await import('@/lib/supabase/server')
  const { data, error } = await createPublicClient()
    .from('public_tenant')
    .select(
      'id, slug, name, logo_url, brand_color, invert_color, phone_country_code, primary_phone, facebook_id, instagram_id, whatsapp_channel_url, payment_warning_text, privacy_notice_html, faq, allowed_states',
    )
    .eq('id', id)
    .maybeSingle()
  if (error) throw new Error(`No se pudo cargar el cliente: ${error.message}`)
  if (!data) throw new Error('Cliente no encontrado o inactivo')
  return data as PublicTenant
}

/**
 * Id del cliente de la request (`x-tenant-id`, puesto por el proxy) sin cargar sus datos públicos.
 * Lo usa el panel (`requireMember`): con la caché del resolver aún vigente, un cliente recién suspendido
 * sigue llegando aquí y sus escrituras deben fallar con `tenant_suspended` (no con un error de carga:
 * `public_tenant` excluye a los suspendidos). Sin header → `notFound()`.
 */
export async function getTenantId(): Promise<string> {
  const id = (await headers()).get(TENANT_HEADER)
  if (!id) notFound()
  return id
}

/**
 * Cliente de la request actual: lee `x-tenant-id` (puesto por el proxy) fuera del ámbito
 * cacheado y delega en `loadPublicTenant` (sin header → `notFound()`). Memoizado por request con `React.cache`.
 */
export const getTenant = cache(async (): Promise<PublicTenant> => {
  const id = (await headers()).get(TENANT_HEADER)
  // Sin header (no debería pasar: el proxy corre en todo salvo estáticos) → 404, no un 500.
  if (!id) notFound()
  return loadPublicTenant(id)
})
