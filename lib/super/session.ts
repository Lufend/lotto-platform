import 'server-only'
import { cache } from 'react'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { createServerSupabase } from '@/lib/supabase/server'
import { SUPER_LOGIN, SUPER_PATH_HEADER, superLoginUrl } from '@/lib/super/paths'

export type SuperadminContext = { userId: string; email: string }

type Resolution = { kind: 'anon' } | { kind: 'none' } | { kind: 'super'; ctx: SuperadminContext }

type SessionClient = Awaited<ReturnType<typeof createServerSupabase>>

/** `is_superadmin()` con el cliente de sesión (lee la membresía global del usuario autenticado). */
export async function checkSuperadmin(supabase: SessionClient): Promise<boolean> {
  const { data, error } = await supabase.rpc('is_superadmin')
  if (error) throw new Error(`No se pudo verificar el acceso: ${error.code ?? 'error'}`)
  return data === true
}

/** Usuario de la sesión (cookies) y si es superadmin de la plataforma. Memoizado por request. */
const resolveSuperadmin = cache(async (): Promise<Resolution> => {
  const supabase = await createServerSupabase()
  const { data, error } = await supabase.auth.getUser()
  if (error || !data.user) return { kind: 'anon' }
  if (!(await checkSuperadmin(supabase))) return { kind: 'none' }
  return { kind: 'super', ctx: { userId: data.user.id, email: data.user.email ?? '' } }
})

/** Superadmin de la sesión actual, o null (sin sesión o sin acceso). No redirige. */
export async function getSuperadmin(): Promise<SuperadminContext | null> {
  const r = await resolveSuperadmin()
  return r.kind === 'super' ? r.ctx : null
}

/**
 * Exige superadmin de plataforma (`is_superadmin()`).
 * - Sin sesión → `/super/login?next=<ruta actual>`.
 * - Con sesión pero sin acceso → cierra la sesión y `/super/login?e=sin-acceso`.
 * Cada `super_*` vuelve a verificarlo en la base (forbidden).
 */
export async function requireSuperadmin(): Promise<SuperadminContext> {
  const r = await resolveSuperadmin()
  if (r.kind === 'anon') redirect(superLoginUrl((await headers()).get(SUPER_PATH_HEADER)))
  if (r.kind === 'none') {
    await signOutQuietly()
    redirect(`${SUPER_LOGIN}?e=sin-acceso`)
  }
  return r.ctx
}

/** Ver `signOutQuietly` del panel: el token revocado deja de validar y el proxy limpia las cookies. */
async function signOutQuietly() {
  try {
    const supabase = await createServerSupabase()
    await supabase.auth.signOut({ scope: 'local' })
  } catch {
    // Sin sesión que cerrar: igual se manda al login.
  }
}
