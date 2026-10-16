import 'server-only'
import { createServiceClient } from '@/lib/supabase/service'
import { MESSAGES, logApiError } from '@/lib/api/errors'
import type { MemberContext, Role } from '@/lib/admin/member'

/*
 * Cliente suspendido del lado de la app. Las escrituras `admin_*` ya fallan en la base con
 * `tenant_suspended` (0024: `panel_tenant_writable`), pero las del panel que usan service role (invitar /
 * reenviar invitación, subir imágenes) se saltan ese chequeo: llaman a `suspendedWriteError` antes de
 * escribir. El superadmin de plataforma nunca se bloquea (igual que en SQL).
 */

/** Regla pura: escritura bloqueada si el cliente está suspendido y quien escribe no es superadmin. */
export function isWriteBlocked(role: Role, tenantStatus: string | null | undefined): boolean {
  return role !== 'superadmin' && tenantStatus === 'suspended'
}

/**
 * Texto de error si el miembro no puede escribir porque su cliente está suspendido, o null si puede.
 * Lee el estado al momento (no la caché del resolver). Si la lectura falla, bloquea con el error genérico.
 * Llamar después de `requireMember`.
 */
export async function suspendedWriteError(member: Pick<MemberContext, 'role' | 'tenantId'>): Promise<string | null> {
  if (member.role === 'superadmin') return null
  const { data, error } = await createServiceClient().from('tenants').select('status').eq('id', member.tenantId).maybeSingle()
  if (error) {
    logApiError('tenant_status', error)
    return MESSAGES.internal
  }
  return isWriteBlocked(member.role, (data as { status?: string } | null)?.status) ? MESSAGES.tenant_suspended : null
}
