'use server'

import { headers } from 'next/headers'
import { requireSuperadmin } from '@/lib/super/session'
import { createServerSupabase } from '@/lib/supabase/server'
import { MESSAGES, logApiError, rpcFieldError } from '@/lib/api/errors'
import { issuesByKey } from '@/lib/admin/schemas'
import { requestHost } from '@/lib/tenant'
import { inviteTenantAdmin, type TenantInviteResult } from '@/lib/super/invite'
import { addVercelDomainWithWww, vercelDnsRows, type DnsRecord, type VercelDomainResult } from '@/lib/super/vercel'
import { createTenantSchema, tenantAcceptUrl } from '@/lib/super/tenant-form'

export type CreateTenantResult =
  | { ok: false; error: string; fieldErrors?: Record<string, string> }
  | {
      ok: true
      tenant: { id: string; slug: string; name: string; domain: string }
      vercel: VercelDomainResult
      /** Variante `www.` (solo si el dominio es raíz): redirige al dominio raíz. */
      www: { domain: string; status: VercelDomainResult['status']; message?: string } | null
      /** Registros DNS a pedir al cliente (dominio, verificación y `www.`). */
      dns: DnsRecord[]
      invite: TenantInviteResult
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
 * Alta de cliente: `super_create_tenant` (sesión) → `addVercelDomainWithWww` → invitación del primer administrador
 * (`inviteTenantAdmin`: `decideInvite` con `super_add_member`). Si Vercel o la invitación fallan, el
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

  const { main: vercel, www } = await addVercelDomainWithWww(domain)

  const h = await headers()
  const acceptUrl = tenantAcceptUrl(domain, requestHost(h.get('host') ?? '', h.get('x-forwarded-host')))
  const invite = await inviteTenantAdmin(supabase, tenantId, admin_email, acceptUrl)

  return {
    ok: true,
    tenant: { id: tenantId, slug, name, domain },
    vercel,
    www: www ? { domain: www.domain, status: www.result.status, message: www.result.message } : null,
    dns: vercel.status === 'added' || vercel.status === 'exists' ? vercelDnsRows(domain, vercel, www) : [],
    invite,
    acceptUrl,
  }
}
