import 'server-only'
import { updateTag } from 'next/cache'

/** Tag de los datos públicos cacheados del cliente (`loadPublicTenant`). */
export const tenantTag = (tenantId: string) => `tenant:${tenantId}`

/**
 * Invalida al instante los datos públicos cacheados del cliente tras un cambio desde el panel.
 * `updateTag` (solo Server Actions): la siguiente visita espera datos frescos en vez de servir
 * los viejos (lectura de lo propio), a diferencia de `revalidateTag(tag, 'max')`.
 */
export function invalidateTenantPublicData(tenantId: string): void {
  updateTag(tenantTag(tenantId))
}
