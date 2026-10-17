import type { EmailOtpType } from '@supabase/supabase-js'

/**
 * Tipos de enlace de correo que aceptan `/admin/aceptar` y `/super/aceptar`: invitación y recuperación de
 * contraseña. Las plantillas de Supabase (docs/DEPLOY.md) mandan `{{ .RedirectTo }}?token_hash=…&type=…`.
 */
const OTP_TYPES = ['invite', 'recovery'] as const satisfies readonly EmailOtpType[]
export type AcceptOtpType = (typeof OTP_TYPES)[number]

export type AcceptLink = { tokenHash: string; type: AcceptOtpType } | null

/**
 * Lee el enlace de Supabase: `token_hash` + `type` (se verifican en el servidor con `verifyOtp`). No hay
 * flujo implícito (`#access_token`) ni PKCE (`?code`): cualquier otro formato es un enlace inválido.
 */
export function parseAcceptLink(params: URLSearchParams): AcceptLink {
  const tokenHash = params.get('token_hash')
  const type = params.get('type')
  if (tokenHash && type && (OTP_TYPES as readonly string[]).includes(type) && tokenHash.length <= 512) {
    return { tokenHash, type: type as AcceptOtpType }
  }
  return null
}

/** `token_hash` + `type` del formulario "Continuar" (POST) como parámetros de `parseAcceptLink`. */
export function acceptLinkFromForm(formData: FormData): URLSearchParams {
  const params = new URLSearchParams()
  for (const key of ['token_hash', 'type']) {
    const v = formData.get(key)
    if (typeof v === 'string') params.set(key, v)
  }
  return params
}

/**
 * Cookie httpOnly de 15 min que deja definir la contraseña en `/admin/aceptar` (o `/super/aceptar`): la pone
 * la verificación del enlace (el POST de "Continuar" en `…/aceptar`) y la borra el guardado de la contraseña. Su valor es el
 * id del usuario verificado (no sirve para otra cuenta del mismo navegador).
 */
export const INVITE_COOKIE = 'invite_verified'
export const INVITE_COOKIE_MAX_AGE = 15 * 60

export function inviteCookieOptions(production: boolean, path: '/admin' | '/super' = '/admin') {
  return { httpOnly: true, sameSite: 'lax' as const, secure: production, path, maxAge: INVITE_COOKIE_MAX_AGE }
}
