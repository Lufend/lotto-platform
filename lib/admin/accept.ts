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
