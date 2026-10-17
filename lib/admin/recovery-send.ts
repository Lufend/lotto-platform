import 'server-only'
import { createServiceClient } from '@/lib/supabase/service'
import { createPublicClient } from '@/lib/supabase/server'
import { serverEnv } from '@/lib/env'
import { logApiError } from '@/lib/api/errors'
import { RECOVERY_LIMITS, recoveryLimitKeys } from '@/lib/admin/recovery'

type Service = ReturnType<typeof createServiceClient>

/** ¿Puede recuperar la contraseña en este sitio? Cliente: miembro admin/vendedor; plataforma: superadmin. */
export type RecoveryScope = { kind: 'tenant'; tenantId: string } | { kind: 'platform' }

async function underLimit(db: Service, key: string, max: number, window: string): Promise<boolean> {
  const { data, error } = await db.rpc('hit_rate_limit', { p_key: key, p_max: max, p_window: window })
  if (error) throw error
  return data === true
}

async function eligible(db: Service, userId: string, scope: RecoveryScope): Promise<boolean> {
  let q = db.from('members').select('id').eq('user_id', userId)
  q = scope.kind === 'tenant' ? q.eq('tenant_id', scope.tenantId).in('role', ['admin', 'seller']) : q.is('tenant_id', null).eq('role', 'superadmin')
  const { data, error } = await q.limit(1)
  if (error) throw error
  return (data ?? []).length > 0
}

/**
 * Envía el enlace de recuperación (`resetPasswordForEmail` con `redirectTo` = `/admin/aceptar` del cliente o
 * `/super/aceptar` de la plataforma) solo si el correo es de una cuenta con acceso a este sitio y no se pasó el
 * límite por IP ni por correo (`hit_rate_limit`, llaves con HMAC: sin PII). No devuelve nada: quien llama
 * muestra siempre el mismo mensaje. Los registros nunca incluyen el correo ni la IP.
 */
export async function sendRecovery(email: string, ip: string | null, redirectTo: string | null, scope: RecoveryScope): Promise<void> {
  if (!redirectTo) return
  try {
    const db = createServiceClient()
    const keys = recoveryLimitKeys(email, ip, serverEnv().SUPABASE_SERVICE_ROLE_KEY)
    if (!(await underLimit(db, keys.ip, RECOVERY_LIMITS.ip.max, RECOVERY_LIMITS.ip.window))) return
    if (!(await underLimit(db, keys.email, RECOVERY_LIMITS.email.max, RECOVERY_LIMITS.email.window))) return

    const { data: userId, error } = await db.rpc('auth_user_id_by_email', { p_email: email })
    if (error) throw error
    if (typeof userId !== 'string' || !(await eligible(db, userId, scope))) return

    // Cliente sin sesión ni cookies (flujo implícito de supabase-js: sin verificador PKCE en este navegador);
    // la plantilla "Reset password" arma `{{ .RedirectTo }}?token_hash=…&type=recovery` (docs/DEPLOY.md).
    const { error: sendErr } = await createPublicClient().auth.resetPasswordForEmail(email, { redirectTo })
    if (sendErr && sendErr.status !== 429 && sendErr.code !== 'over_email_send_rate_limit') {
      logApiError('recover:send', sendErr)
    }
  } catch (err) {
    logApiError('recover', err)
  }
}
