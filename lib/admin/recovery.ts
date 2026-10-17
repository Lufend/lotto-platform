import { createHmac } from 'node:crypto'
import { z } from 'zod'

/*
 * Recuperación de contraseña (`/admin/recuperar`, `/super/recuperar`). Puro (sin Auth ni base): llaves del
 * límite y validación. El envío está en `recovery-send.ts`.
 */

export { RECOVERY_SENT } from '@/lib/admin/recovery-message'

/** Por IP: 10 solicitudes / 15 min. Por correo: 3 / hora (además del límite propio de Supabase Auth). */
export const RECOVERY_LIMITS = {
  ip: { max: 10, window: '15 minutes' },
  email: { max: 3, window: '1 hour' },
} as const

export const recoveryEmailSchema = z
  .string()
  .transform((s) => s.trim().toLowerCase())
  .pipe(z.email().max(254))

/**
 * Llaves de `hit_rate_limit` sin PII: HMAC-SHA256 (secreto del servidor) del correo normalizado y de la IP,
 * truncado a 32 hex. Sin IP → cubeta `unknown` (como las demás llaves por IP).
 */
export function recoveryLimitKeys(email: string, ip: string | null, secret: string): { ip: string; email: string } {
  const h = (v: string) => createHmac('sha256', secret).update(v).digest('hex').slice(0, 32)
  return {
    ip: `recover:ip:${h(`ip:${ip?.trim() || 'unknown'}`)}`,
    email: `recover:email:${h(`email:${email.trim().toLowerCase()}`)}`,
  }
}
