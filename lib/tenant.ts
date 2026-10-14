import { cache } from 'react'
import { headers } from 'next/headers'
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
}

/** Minúsculas, sin puerto, sin `www.` inicial y sin punto final. */
export function normalizeHost(host: string): string {
  let h = host.trim().toLowerCase()
  h = h.replace(/:\d+$/, '')
  h = h.replace(/\.$/, '')
  if (h.startsWith('www.')) h = h.slice(4)
  return h
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * Reglas de host de desarrollo (`<slug>.localhost`, `localhost?tenant=`): activas fuera de
 * producción o con `ALLOW_DEV_TENANT_HOSTS=true`. En producción saltarían el mapeo dominio→cliente.
 */
export function devTenantHostsEnabled(): boolean {
  return process.env.NODE_ENV !== 'production' || process.env.ALLOW_DEV_TENANT_HOSTS === 'true'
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
    .select('id, slug, name, logo_url, brand_color, invert_color')
    .eq('id', id)
    .maybeSingle()
  if (error) throw new Error(`No se pudo cargar el cliente: ${error.message}`)
  if (!data) throw new Error('Cliente no encontrado o inactivo')
  return data as PublicTenant
}

/**
 * Cliente de la request actual: lee `x-tenant-id` (puesto por el proxy) fuera del ámbito
 * cacheado y delega en `loadPublicTenant`. Memoizado por request con `React.cache`.
 */
export const getTenant = cache(async (): Promise<PublicTenant> => {
  const id = (await headers()).get(TENANT_HEADER)
  if (!id) throw new Error('Request sin x-tenant-id: la ruta pública requiere el proxy de clientes')
  return loadPublicTenant(id)
})
