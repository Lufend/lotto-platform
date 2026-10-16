import 'server-only'
import { createServerSupabase } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import { logApiError, rpcFieldError } from '@/lib/api/errors'
import { decideInvite, inviteOutcomeResult, type InviteOutcome } from '@/lib/admin/invite-flow'
import { lookupAccount, sendInviteTo } from '@/lib/admin/invite-accounts'

type SessionClient = Awaited<ReturnType<typeof createServerSupabase>>

export type TenantInviteResult = { ok: boolean; outcome: InviteOutcome; message: string }

/**
 * Invita a un administrador del cliente desde la plataforma: `decideInvite` con `super_add_member` (sesión;
 * verifica superadmin, toma el candado de admins y audita) en lugar del insert del panel. Lo usan el alta
 * de clientes y el detalle de cliente. Llamar después de `requireSuperadmin()`.
 */
export async function inviteTenantAdmin(
  supabase: SessionClient,
  tenantId: string,
  email: string,
  acceptUrl: string | null,
): Promise<TenantInviteResult> {
  const db = createServiceClient()
  let outcome: InviteOutcome
  try {
    ;({ outcome } = await decideInvite(email, {
      lookup: (e) => lookupAccount(db, e),
      send: (e) => sendInviteTo(db, e, acceptUrl, 'super_invite:send'),
      insertMember: async (userId) => {
        const { error } = await supabase.rpc('super_add_member', { p_tenant_id: tenantId, p_user_id: userId, p_role: 'admin' })
        if (!error) return 'ok'
        const { code, field } = rpcFieldError(error)
        if (code === 'invalid_input' && field === 'member') return 'duplicate'
        logApiError('super_add_member', error)
        return 'error'
      },
      deleteUser: async (userId) => {
        const { error } = await db.auth.admin.deleteUser(userId)
        if (error) logApiError('super_invite:rollback', error)
      },
    }))
  } catch (err) {
    logApiError('super_invite', err)
    outcome = 'error'
  }
  const res = inviteOutcomeResult(outcome, email)
  const message = res.ok ? (res.message ?? '') : (res.fieldErrors?.email ?? res.error)
  return { ok: res.ok, outcome, message }
}
