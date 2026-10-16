import type { SupabaseClient } from '@supabase/supabase-js'

export type PurgeOrphanImagesResult = { dryRun: boolean; candidates: string[]; removed: string[] }

const BUCKET = 'public-assets'
const CHUNK = 100

/**
 * Imágenes huérfanas del bucket `public-assets`: objetos `<tenant_id>/…` de un cliente existente, de más de
 * 24 h y sin referencia en ninguna fila (logo, portadas, imágenes del premio y del boleto, ganador, HTML del
 * premio y aviso de privacidad). La lista sale de la RPC `orphan_public_images` (solo service_role).
 *
 * El borrado va por la API de Storage (`remove`): borrar filas de `storage.objects` por SQL no borra el
 * archivo (y Supabase lo bloquea con `storage.protect_delete`). Por defecto es **dry run**: solo devuelve los
 * candidatos. `client` debe ser un cliente con service role (sin `server-only` para poder usarse desde scripts).
 */
export async function purgeOrphanImages(
  client: SupabaseClient,
  opts: { dryRun?: boolean; tenantId?: string | null; limit?: number } = {},
): Promise<PurgeOrphanImagesResult> {
  const dryRun = opts.dryRun ?? true
  const { data, error } = await client.rpc('orphan_public_images', {
    p_tenant_id: opts.tenantId ?? null,
    p_limit: opts.limit ?? 1000,
  })
  if (error) throw new Error(`orphan_public_images: ${error.message}`)
  const candidates = ((data ?? []) as { name: string }[]).map((r) => r.name)
  const removed: string[] = []
  if (dryRun) return { dryRun, candidates, removed }
  for (let i = 0; i < candidates.length; i += CHUNK) {
    const { data: gone, error: e } = await client.storage.from(BUCKET).remove(candidates.slice(i, i + CHUNK))
    if (e) throw new Error(`storage.remove: ${e.message}`)
    for (const o of gone ?? []) removed.push(o.name)
  }
  removed.sort()
  return { dryRun, candidates, removed }
}
