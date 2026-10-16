'use server'

import { headers } from 'next/headers'
import { requireSuperadmin } from '@/lib/super/session'
import { createServerSupabase } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import { MESSAGES, logApiError, rpcFieldError } from '@/lib/api/errors'
import { issuesByKey } from '@/lib/admin/schemas'
import { requestHost } from '@/lib/tenant'
import { decideInvite, inviteOutcomeResult, type InviteOutcome } from '@/lib/admin/invite-flow'
import { lookupAccount, sendInviteTo } from '@/lib/admin/invite-accounts'
import { addVercelDomain, type VercelDomainResult } from '@/lib/super/vercel'
import { createTenantSchema, suggestedDnsRecord, tenantAcceptUrl } from '@/lib/super/tenant-form'

export type CreateTenantResult =
  | { ok: false; error: string; fieldErrors?: Record<string, string> }
  | {
      ok: true
      tenant: { id: string; slug: string; name: string; domain: string }
      vercel: VercelDomainResult
      dns: { type: string; name: string; value: string } | null
      invite: { ok: boolean; outcome: InviteOutcome; message: string }
      acceptUrl: string | null
    }

const CHECK_FIELDS = 'Revisa los campos marcados.'

/** Texto de cada `invalid_input` de `super_create_tenant` (DETAIL = campo). */
const CREATE_FIELD_ERRORS: Record<string, string> = {
  slug: 'Ese identificador ya existe o no es válido.',
  name: 'Escribe un nombre de 1 a 100 caracteres.',
  domain: 'Ese dominio ya está registrado en otro cliente o no es válido.',
  brand_color: 'Color en formato #RRGGBB.',
}

/**
 * Alta de cliente: `super_create_tenant` (sesión) → `addVercelDomain` → invitación del primer administrador
 * (`decideInvite` con `super_add_member` en lugar del insert del panel). Si Vercel o la invitación fallan, el
 * cliente ya quedó creado: se informa como paso pendiente en la pantalla de resultado.
 */
export async function createTenant(input: unknown): Promise<CreateTenantResult> {
  await requireSuperadmin()
  const parsed = createTenantSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: CHECK_FIELDS, fieldErrors: issuesByKey(parsed.error) }
  const { slug, name, domain, brand_color, admin_email } = parsed.data

  const supabase = await createServerSupabase()
  const { data: tenantId, error } = await supabase.rpc('super_create_tenant', {
    p_slug: slug,
    p_name: name,
    p_domain: domain,
    p_brand_color: brand_color,
  })
  if (error || typeof tenantId !== 'string') {
    const { code, field } = rpcFieldError(error)
    if (code === 'invalid_input' && field && CREATE_FIELD_ERRORS[field]) {
      return { ok: false, error: CHECK_FIELDS, fieldErrors: { [field]: CREATE_FIELD_ERRORS[field] } }
    }
    if (code === 'internal') logApiError('super_create_tenant', error ?? new Error('sin id'))
    return { ok: false, error: MESSAGES[code] }
  }

  const vercel = await addVercelDomain(domain)

  const h = await headers()
  const acceptUrl = tenantAcceptUrl(domain, requestHost(h.get('host') ?? '', h.get('x-forwarded-host')))
  const invite = await inviteFirstAdmin(supabase, tenantId, admin_email, acceptUrl)

  return {
    ok: true,
    tenant: { id: tenantId, slug, name, domain },
    vercel,
    dns: vercel.status === 'added' || vercel.status === 'exists' ? suggestedDnsRecord(domain, vercel.apexName) : null,
    invite,
    acceptUrl,
  }
}

type SessionClient = Awaited<ReturnType<typeof createServerSupabase>>

/** Invitación del primer administrador. `super_add_member` (sesión) verifica superadmin, bloquea y audita. */
async function inviteFirstAdmin(
  supabase: SessionClient,
  tenantId: string,
  email: string,
  acceptUrl: string | null,
): Promise<{ ok: boolean; outcome: InviteOutcome; message: string }> {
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
