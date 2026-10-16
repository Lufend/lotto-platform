import 'server-only'
import { cache } from 'react'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { getTenantId } from '@/lib/tenant'
import { createServerSupabase } from '@/lib/supabase/server'
import { ADMIN_DENIED, ADMIN_PATH_HEADER, loginUrl } from '@/lib/admin/paths'
import { hasRole, pickMembership, type MemberContext, type MemberRow, type Role } from '@/lib/admin/member'

export type { MemberContext, Role } from '@/lib/admin/member'

type Resolution = { kind: 'anon' } | { kind: 'none' } | { kind: 'member'; member: MemberContext }

/**
 * Membresía del usuario de la sesión (cookies) en el cliente de la request, leída con el cliente
 * de sesión: RLS de `members` deja ver al usuario sus propias filas. Memoizada por request.
 */
const resolveMember = cache(async (): Promise<Resolution> => {
  // Solo el id (no `getTenant()`): un cliente suspendido aún resuelto por la caché del proxy no debe
  // romper las acciones; sus escrituras fallan con `tenant_suspended` (SQL o `suspendedWriteError`).
  const tenantId = await getTenantId()
  const supabase = await createServerSupabase()
  const { data, error } = await supabase.auth.getUser()
  if (error || !data.user) return { kind: 'anon' }
  const user = data.user

  const membership = await fetchMembership(supabase, user.id, tenantId)
  if (!membership) return { kind: 'none' }
  return {
    kind: 'member',
    member: { userId: user.id, email: user.email ?? '', tenantId, ...membership },
  }
})

/** Miembro de la sesión actual en este cliente, o null (sin sesión o sin acceso). No redirige. */
export async function getMember(): Promise<MemberContext | null> {
  const r = await resolveMember()
  return r.kind === 'member' ? r.member : null
}

type SessionClient = Awaited<ReturnType<typeof createServerSupabase>>

/** Membresía efectiva (rol, vendedor) de `userId` en `tenantId` leída con el cliente de sesión, o null. */
export async function fetchMembership(supabase: SessionClient, userId: string, tenantId: string) {
  const { data, error } = await supabase
    .from('members')
    .select('tenant_id, role, seller_id')
    .eq('user_id', userId)
    .or(`tenant_id.eq.${tenantId},tenant_id.is.null`)
  if (error) throw new Error(`No se pudo leer la membresía: ${error.code ?? 'error'}`)
  return pickMembership((data ?? []) as MemberRow[], tenantId)
}

/**
 * Exige un miembro del cliente actual (superadmin vale para cualquiera).
 * - Sin sesión → `/admin/login?next=<ruta actual>`.
 * - Con sesión pero sin membresía en este cliente → cierra la sesión y `/admin/login?e=sin-acceso`.
 * - Miembro con un rol fuera de `roles` → `/admin/denegado` (sin cerrar sesión).
 */
export async function requireMember(roles?: Role[]): Promise<MemberContext> {
  const r = await resolveMember()
  if (r.kind === 'anon') {
    redirect(loginUrl((await headers()).get(ADMIN_PATH_HEADER)))
  }
  if (r.kind === 'none') {
    await signOutQuietly()
    redirect('/admin/login?e=sin-acceso')
  }
  if (!hasRole(r.member.role, roles)) redirect(ADMIN_DENIED)
  return r.member
}

/**
 * Cierra la sesión en Supabase (revoca el refresh token). Desde un Server Component no se pueden
 * borrar cookies; el token revocado deja de validar en `getUser()` y el proxy limpia las cookies.
 */
async function signOutQuietly() {
  try {
    const supabase = await createServerSupabase()
    await supabase.auth.signOut({ scope: 'local' })
  } catch {
    // Sin sesión que cerrar: igual se manda al login.
  }
}
