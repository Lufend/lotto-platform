import 'server-only'
import { createServiceClient } from '@/lib/supabase/service'
import type { TenantLookup } from '@/lib/tenant'
import type { TenantSite } from '@/lib/public-routes'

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

/** Antigüedad máxima de los datos del sitio de un cliente en la caché (como la resolución del cliente). */
export const SITE_TTL_MS = 60_000
/**
 * Antigüedad mínima para volver a consultar cuando una ruta parece no existir: una rifa recién publicada
 * funciona al momento, pero un barrido de códigos al azar consulta la base a lo más una vez cada 5 s por cliente.
 */
export const SITE_REFRESH_MIN_MS = 5_000

const siteCache = new Map<string, { value: TenantSite; fetched: number }>()
const siteInflight = new Map<string, Promise<TenantSite>>()
/** Sube al vaciar la caché: una consulta que empezó antes no guarda su resultado (ya viejo). */
let siteGeneration = 0

/**
 * Datos del sitio público del cliente que necesita el proxy para responder 404 reales: códigos de rifas
 * publicadas (`public_raffles`) y los flags `roulette_public` / `source_aliases_enabled` de `settings`.
 * Devuelve la copia en caché si tiene menos de `maxAgeMs` (60 s por defecto; el proxy pasa
 * `SITE_REFRESH_MIN_MS` para refrescar antes de responder 404). Consultas simultáneas del mismo cliente
 * comparten una sola petición. Lanza si la base falla (el proxy deja pasar la request).
 */
export async function getTenantSite(tenantId: string, maxAgeMs: number = SITE_TTL_MS): Promise<TenantSite> {
  const hit = siteCache.get(tenantId)
  if (hit && Date.now() - hit.fetched < maxAgeMs) return hit.value
  const pending = siteInflight.get(tenantId)
  if (pending) return pending
  const generation = siteGeneration
  const p = fetchTenantSite(tenantId)
    .then((value) => {
      if (generation === siteGeneration) {
        if (siteCache.size >= MAX_ENTRIES) siteCache.clear()
        siteCache.set(tenantId, { value, fetched: Date.now() })
      }
      return value
    })
    .finally(() => {
      if (siteInflight.get(tenantId) === p) siteInflight.delete(tenantId)
    })
  siteInflight.set(tenantId, p)
  return p
}

async function fetchTenantSite(tenantId: string): Promise<TenantSite> {
  const db = createServiceClient()
  const [raffles, tenant] = await Promise.all([
    db.from('public_raffles').select('code').eq('tenant_id', tenantId),
    db.from('tenants').select('settings').eq('id', tenantId).maybeSingle(),
  ])
  if (raffles.error) throw new Error(`Error leyendo rifas del cliente: ${raffles.error.message}`)
  if (tenant.error) throw new Error(`Error leyendo opciones del cliente: ${tenant.error.message}`)
  const settings = (tenant.data?.settings ?? {}) as Record<string, unknown>
  return {
    codes: new Set((raffles.data ?? []).map((r) => String(r.code).toLowerCase())),
    // Mismos defaults que lib/tenant-settings.ts (false).
    roulettePublic: settings.roulette_public === true,
    sourceAliasesEnabled: settings.source_aliases_enabled === true,
  }
}

/**
 * Vacía las cachés en memoria (clientes y sitios, todas las entradas). Solo la usa la ruta de desarrollo del proxy
 * (`DEV_RESOLVER_CACHE_PATH`): la caché vive en el proceso del proxy, que Next ejecuta aparte del
 * render (no se comparte con Server Actions), así que en producción los cambios se ven al vencer el TTL.
 */
export function clearTenantResolverCache(): void {
  cache.clear()
  siteCache.clear()
  siteInflight.clear()
  siteGeneration++
}
