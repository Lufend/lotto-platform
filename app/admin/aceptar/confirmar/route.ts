import type { NextRequest } from 'next/server'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { createServerSupabase } from '@/lib/supabase/server'
import { INVITE_COOKIE, inviteCookieOptions, parseAcceptLink } from '@/lib/admin/accept'
import { ADMIN_ACCEPT } from '@/lib/admin/paths'
import { logApiError } from '@/lib/api/errors'

/**
 * Canjea el enlace de invitación/confirmación de Supabase por una sesión (cookies) y vuelve a
 * `/admin/aceptar` para definir la contraseña. Route Handler porque escribe cookies. Si el canje funciona
 * deja la cookie `invite_verified` (15 min, id del usuario) que exige el formulario de contraseña.
 */
export async function GET(request: NextRequest) {
  const link = parseAcceptLink(request.nextUrl.searchParams)
  let ok = false
  if (link) {
    const supabase = await createServerSupabase()
    const { data, error } =
      link.kind === 'otp'
        ? await supabase.auth.verifyOtp({ type: link.type, token_hash: link.tokenHash })
        : await supabase.auth.exchangeCodeForSession(link.code)
    if (error) logApiError('admin/aceptar', error)
    ok = !error && !!data.user
    if (ok && data.user) {
      ;(await cookies()).set(INVITE_COOKIE, data.user.id, inviteCookieOptions(process.env.NODE_ENV === 'production'))
    }
  }
  // Ruta relativa: detrás del proxy `request.url` puede traer el host interno del servidor.
  redirect(ok ? ADMIN_ACCEPT : `${ADMIN_ACCEPT}?e=enlace`)
}
