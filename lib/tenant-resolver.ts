import 'server-only'
import { createServiceClient } from '@/lib/supabase/service'
import type { TenantLookup } from '@/lib/tenant'

export type ResolvedTenant = { id: string; status: 'active' | 'suspended' }

const TTL_MS = 60_000
const MAX_ENTRIES = 1000
const cache = new Map<string, { value: ResolvedTenant | null; expires: number }>()

/**
 * Resuelve slug/dominio → { id, status } con el service role (incluye suspendidos,
 * que `public_tenant` excluye). Resultado (también "no encontrado") cacheado 60 s en memoria.
 */
export async function resolveTenant(lookup: Exclude<TenantLookup, { kind: 'platform' }>): Promise<ResolvedTenant | null> {
  const key = lookup.kind === 'slug' ? `slug:${lookup.slug}` : `domain:${lookup.domain}`
  const now = Date.now()
  const hit = cache.get(key)
  if (hit && hit.expires > now) return hit.value

  const db = createServiceClient()
  let value: ResolvedTenant | null
  if (lookup.kind === 'slug') {
    const { data, error } = await db.from('tenants').select('id, status').eq('slug', lookup.slug).maybeSingle()
    if (error) throw new Error(`Error resolviendo cliente: ${error.message}`)
    value = data as ResolvedTenant | null
  } else {
    const { data, error } = await db
      .from('tenant_domains')
      .select('tenants!inner(id, status)')
      .eq('domain', lookup.domain)
      .maybeSingle()
    if (error) throw new Error(`Error resolviendo cliente: ${error.message}`)
    value = (data?.tenants as unknown as ResolvedTenant | undefined) ?? null
  }

  if (cache.size >= MAX_ENTRIES) cache.clear()
  cache.set(key, { value, expires: now + TTL_MS })
  return value
}

/**
 * Vacía la caché en memoria (todas las entradas). Solo la usa la ruta de desarrollo del proxy
 * (`DEV_RESOLVER_CACHE_PATH`): la caché vive en el proceso del proxy, que Next ejecuta aparte del
 * render (no se comparte con Server Actions), así que en producción los cambios se ven al vencer el TTL.
 */
export function clearTenantResolverCache(): void {
  cache.clear()
}
