import type { NextRequest } from 'next/server'
import { redirect } from 'next/navigation'
import { confirmAcceptLink } from '@/lib/admin/accept-server'
import { SUPER_ACCEPT } from '@/lib/super/paths'

/** Canjea el enlace de recuperación del superadmin (`verifyOtp`) y vuelve a `/super/aceptar`. */
export async function GET(request: NextRequest) {
  const ok = await confirmAcceptLink(request.nextUrl.searchParams, '/super', 'super/aceptar')
  redirect(ok ? SUPER_ACCEPT : `${SUPER_ACCEPT}?e=enlace`)
}
