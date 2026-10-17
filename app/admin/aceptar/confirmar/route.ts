import type { NextRequest } from 'next/server'
import { redirect } from 'next/navigation'
import { confirmAcceptLink } from '@/lib/admin/accept-server'
import { ADMIN_ACCEPT } from '@/lib/admin/paths'

/**
 * Canjea el enlace de invitación o recuperación (`token_hash` + `type`, `verifyOtp` en el servidor) por una
 * sesión (cookies) y vuelve a `/admin/aceptar` para definir la contraseña. Route Handler porque escribe
 * cookies; deja la cookie `invite_verified` (15 min, id del usuario) que exige el formulario de contraseña.
 */
export async function GET(request: NextRequest) {
  const ok = await confirmAcceptLink(request.nextUrl.searchParams, '/admin', 'admin/aceptar')
  // Ruta relativa: detrás del proxy `request.url` puede traer el host interno del servidor.
  redirect(ok ? ADMIN_ACCEPT : `${ADMIN_ACCEPT}?e=enlace`)
}
