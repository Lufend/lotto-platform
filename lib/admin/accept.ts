import type { EmailOtpType } from '@supabase/supabase-js'

/** Tipos de enlace de correo de Supabase que acepta `/admin/aceptar` (invitación, confirmación, recuperación…). */
const OTP_TYPES: readonly EmailOtpType[] = ['invite', 'signup', 'magiclink', 'recovery', 'email_change', 'email']

export type AcceptLink =
  | { kind: 'otp'; tokenHash: string; type: EmailOtpType }
  | { kind: 'code'; code: string }
  | null

/**
 * Lee el enlace de Supabase: `token_hash` + `type` (plantilla de correo con TokenHash → `verifyOtp`)
 * o `code` (flujo PKCE → `exchangeCodeForSession`). El flujo implícito (`#access_token`) no llega
 * al servidor; lo atiende el cliente.
 */
export function parseAcceptLink(params: URLSearchParams): AcceptLink {
  const tokenHash = params.get('token_hash')
  const type = params.get('type')
  if (tokenHash && type && (OTP_TYPES as readonly string[]).includes(type) && tokenHash.length <= 512) {
    return { kind: 'otp', tokenHash, type: type as EmailOtpType }
  }
  const code = params.get('code')
  if (code && code.length <= 512) return { kind: 'code', code }
  return null
}

/**
 * Cookie httpOnly de 15 min que deja definir la contraseña en `/admin/aceptar`: la pone la verificación
 * del enlace (`/admin/aceptar/confirmar` o la sesión del fragmento recién canjeada) y la borra
 * `setPassword`. Su valor es el id del usuario verificado (no sirve para otra cuenta del mismo navegador).
 */
export const INVITE_COOKIE = 'invite_verified'
export const INVITE_COOKIE_MAX_AGE = 15 * 60

export function inviteCookieOptions(production: boolean) {
  return { httpOnly: true, sameSite: 'lax' as const, secure: production, path: '/admin', maxAge: INVITE_COOKIE_MAX_AGE }
}

/** Métodos de `amr` de Supabase que vienen de un enlace de correo (no contraseña, OAuth ni refresh). */
const LINK_METHODS = new Set(['otp', 'invite', 'magiclink', 'recovery', 'email/signup', 'signup', 'email_change', 'email'])

/**
 * true si la sesión nació de un enlace de correo verificado hace ≤ `maxAgeSec` (claim `amr` del JWT, en
 * formato detallado `{ method, timestamp }`). Se usa para el flujo implícito, donde el canje ocurre en
 * el navegador.
 */
export function isFreshLinkAuth(amr: unknown, nowSec: number, maxAgeSec = INVITE_COOKIE_MAX_AGE): boolean {
  if (!Array.isArray(amr)) return false
  return amr.some((e) => {
    if (!e || typeof e !== 'object') return false
    const { method, timestamp } = e as { method?: unknown; timestamp?: unknown }
    return (
      typeof method === 'string' &&
      LINK_METHODS.has(method) &&
      typeof timestamp === 'number' &&
      timestamp <= nowSec + 60 &&
      nowSec - timestamp <= maxAgeSec
    )
  })
}
