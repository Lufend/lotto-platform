'use server'

import { headers } from 'next/headers'
import { refresh } from 'next/cache'
import { z } from 'zod'
import { requireSuperadmin } from '@/lib/super/session'
import { createServerSupabase } from '@/lib/supabase/server'
import { MESSAGES, logApiError, rpcFieldError } from '@/lib/api/errors'
import { invalidateTenantPublicData } from '@/lib/admin/cache'
import { requestHost } from '@/lib/tenant'
import { getTenantDetail, type TenantDetail } from '@/lib/super/tenants'
import { inviteTenantAdmin } from '@/lib/super/invite'
import { addVercelDomain, getVercelDomain, removeVercelDomain, type VercelDomainResult } from '@/lib/super/vercel'
import {
  CACHE_NOTE,
  DOMAIN_FIELD_ERRORS,
  REMOVE_DOMAIN_ERRORS,
  memberEmailSchema,
  type DnsRow,
  type TenantDetailResult,
} from '@/lib/super/tenant-detail'
import { domainInputSchema, suggestedDnsRecord, tenantAcceptUrl } from '@/lib/super/tenant-form'

/*
 * Detalle de cliente (superadmin). Cada acción: `requireSuperadmin()` y RPC `super_*` / `admin_remove_member`
 * con la SESIÓN (la base vuelve a verificar superadmin y audita). Tras cambios de estado o de dominios se
 * invalidan los datos públicos del cliente (`invalidateTenantPublicData`). La caché del resolver de dominios
 * vive en el proceso del proxy (Next lo ejecuta aparte del render): vence sola en ≤ 60 s (CACHE_NOTE).
 */

const uuid = z.uuid()
const GONE = 'Ya no existe; recarga la página.'

type SessionClient = Awaited<ReturnType<typeof createServerSupabase>>

/** Fallo de una RPC sin caso especial: texto de MESSAGES (+ log si es interno). */
function rpcFailure(name: string, error: { message?: string; details?: string | null }): TenantDetailResult {
  const { code } = rpcFieldError(error)
  if (code === 'internal') logApiError(name, error)
  if (code === 'not_found') return { ok: false, error: GONE }
  return { ok: false, error: MESSAGES[code] }
}

/** Cliente (con sus dominios y miembros) o el resultado de error para devolver. */
async function loadTenant(tenantId: unknown): Promise<{ tenant: TenantDetail } | { fail: TenantDetailResult }> {
  const id = uuid.safeParse(tenantId)
  if (!id.success) return { fail: { ok: false, error: MESSAGES.invalid_input } }
  try {
    const tenant = await getTenantDetail(id.data)
    return tenant ? { tenant } : { fail: { ok: false, error: GONE } }
  } catch (err) {
    logApiError('super_get_tenant', err)
    return { fail: { ok: false, error: MESSAGES.internal } }
  }
}

function changed(tenantId: string) {
  invalidateTenantPublicData(tenantId)
  refresh()
}

/** Registros DNS para mostrar: el sugerido (según `apexName`) y los de verificación que pida Vercel. */
function dnsRows(domain: string, v: VercelDomainResult): DnsRow[] {
  const suggested = suggestedDnsRecord(domain, v.apexName)
  return [...(suggested ? [suggested] : []), ...(v.verification ?? []).map((r) => ({ type: r.type, name: r.domain, value: r.value }))]
}

/** Suspende o activa el cliente (`super_set_tenant_status`). */
export async function setTenantStatus(tenantId: unknown, status: unknown): Promise<TenantDetailResult> {
  await requireSuperadmin()
  const id = uuid.safeParse(tenantId)
  if (!id.success || (status !== 'active' && status !== 'suspended')) return { ok: false, error: MESSAGES.invalid_input }
  const supabase = await createServerSupabase()
  const { error } = await supabase.rpc('super_set_tenant_status', { p_tenant_id: id.data, p_status: status })
  if (error) return rpcFailure('super_set_tenant_status', error)
  changed(id.data)
  return { ok: true, message: `${status === 'suspended' ? 'Cliente suspendido' : 'Cliente activado'}; ${CACHE_NOTE}.` }
}

/** Agrega un dominio (`super_add_domain`) y lo da de alta en Vercel. */
export async function addDomain(tenantId: unknown, input: unknown): Promise<TenantDetailResult> {
  await requireSuperadmin()
  const id = uuid.safeParse(tenantId)
  if (!id.success) return { ok: false, error: MESSAGES.invalid_input }
  const parsed = domainInputSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, error: 'Revisa los campos marcados.', fieldErrors: { domain: parsed.error.issues[0]?.message ?? DOMAIN_FIELD_ERRORS.domain } }
  }
  const domain = parsed.data
  const supabase = await createServerSupabase()
  const { error } = await supabase.rpc('super_add_domain', { p_tenant_id: id.data, p_domain: domain })
  if (error) {
    const { code, field } = rpcFieldError(error)
    if (code === 'invalid_input' && field === 'domain') {
      return { ok: false, error: 'Revisa los campos marcados.', fieldErrors: { domain: DOMAIN_FIELD_ERRORS.domain } }
    }
    return rpcFailure('super_add_domain', error)
  }
  changed(id.data)

  const vercel = await addVercelDomain(domain)
  const dns = vercel.status === 'added' || vercel.status === 'exists' ? dnsRows(domain, vercel) : []
  const vercelText =
    vercel.status === 'skipped'
      ? 'Vercel no está configurado en este entorno: agrégalo a mano en Vercel → Settings → Domains.'
      : vercel.status === 'error'
        ? `No se pudo agregar en Vercel. ${vercel.message ?? ''}`.trim()
        : 'Agregado en Vercel.'
  return { ok: true, message: `Dominio ${domain} agregado. ${vercelText} ${capitalize(CACHE_NOTE)}.`, dns }
}

/**
 * Comprueba el dominio en Vercel y guarda el resultado (`super_mark_domain_verified`): verificado si Vercel
 * lo da por verificado; si no, se marca sin verificar y se muestran los registros pendientes.
 */
export async function verifyDomain(tenantId: unknown, domainId: unknown): Promise<TenantDetailResult> {
  await requireSuperadmin()
  const loaded = await loadTenant(tenantId)
  if ('fail' in loaded) return loaded.fail
  const d = loaded.tenant.domains.find((x) => x.id === domainId)
  if (!d) return { ok: false, error: GONE }

  const vercel = await getVercelDomain(d.domain)
  if (vercel.status === 'skipped') {
    return { ok: false, error: 'Vercel no está configurado en este entorno (sin VERCEL_API_TOKEN); no se puede comprobar.' }
  }
  if (vercel.status !== 'exists') return { ok: false, error: vercel.message ?? 'No se pudo comprobar en Vercel.' }

  const verified = vercel.verified === true
  const supabase = await createServerSupabase()
  const { error } = await supabase.rpc('super_mark_domain_verified', { p_domain_id: d.id, p_verified: verified })
  if (error) return rpcFailure('super_mark_domain_verified', error)
  refresh()
  if (verified) return { ok: true, message: `${d.domain} verificado.` }
  return { ok: false, error: `Vercel aún no verifica ${d.domain}. Revisa los registros DNS.`, dns: dnsRows(d.domain, vercel) }
}

/** Marca el dominio como principal (`super_set_primary_domain`). */
export async function setPrimaryDomain(tenantId: unknown, domainId: unknown): Promise<TenantDetailResult> {
  await requireSuperadmin()
  const loaded = await loadTenant(tenantId)
  if ('fail' in loaded) return loaded.fail
  const d = loaded.tenant.domains.find((x) => x.id === domainId)
  if (!d) return { ok: false, error: GONE }
  const supabase = await createServerSupabase()
  const { error } = await supabase.rpc('super_set_primary_domain', { p_domain_id: d.id })
  if (error) return rpcFailure('super_set_primary_domain', error)
  changed(loaded.tenant.id)
  return { ok: true, message: `${d.domain} es ahora el dominio principal.` }
}

/** Quita un dominio (`super_remove_domain`: nunca el único ni el principal) y lo quita de Vercel. */
export async function removeDomain(tenantId: unknown, domainId: unknown): Promise<TenantDetailResult> {
  await requireSuperadmin()
  const loaded = await loadTenant(tenantId)
  if ('fail' in loaded) return loaded.fail
  const d = loaded.tenant.domains.find((x) => x.id === domainId)
  if (!d) return { ok: false, error: GONE }
  const supabase = await createServerSupabase()
  const { error } = await supabase.rpc('super_remove_domain', { p_domain_id: d.id })
  if (error) {
    const { code, field } = rpcFieldError(error)
    if (code === 'invalid_input' && field && REMOVE_DOMAIN_ERRORS[field]) return { ok: false, error: REMOVE_DOMAIN_ERRORS[field] }
    return rpcFailure('super_remove_domain', error)
  }
  changed(loaded.tenant.id)
  const vercel = await removeVercelDomain(d.domain)
  const vercelText =
    vercel.status === 'error' ? ` No se pudo quitar de Vercel: quítalo a mano. ${vercel.message ?? ''}`.trimEnd() : ''
  return { ok: true, message: `Dominio ${d.domain} quitado.${vercelText} ${capitalize(CACHE_NOTE)}.` }
}

/** Invita a un administrador del cliente (mismo flujo que el alta: `super_add_member`). */
export async function inviteMember(tenantId: unknown, email: unknown): Promise<TenantDetailResult> {
  await requireSuperadmin()
  const parsed = memberEmailSchema.safeParse(email)
  if (!parsed.success) return { ok: false, error: 'Revisa los campos marcados.', fieldErrors: { email: 'Correo no válido.' } }
  const loaded = await loadTenant(tenantId)
  if ('fail' in loaded) return loaded.fail
  const primary = loaded.tenant.domains.find((x) => x.is_primary) ?? loaded.tenant.domains[0]
  const h = await headers()
  const acceptUrl = primary ? tenantAcceptUrl(primary.domain, requestHost(h.get('host') ?? '', h.get('x-forwarded-host'))) : null
  const supabase: SessionClient = await createServerSupabase()
  const invite = await inviteTenantAdmin(supabase, loaded.tenant.id, parsed.data, acceptUrl)
  if (!invite.ok) {
    return invite.outcome === 'invalid_email'
      ? { ok: false, error: 'Revisa los campos marcados.', fieldErrors: { email: invite.message } }
      : { ok: false, error: invite.message }
  }
  refresh()
  return { ok: true, message: invite.message }
}

/** Quita el acceso (`admin_remove_member`, atómica; el superadmin de plataforma puede). Solo miembros de este cliente. */
export async function removeMember(tenantId: unknown, memberId: unknown): Promise<TenantDetailResult> {
  await requireSuperadmin()
  const loaded = await loadTenant(tenantId)
  if ('fail' in loaded) return loaded.fail
  const m = loaded.tenant.members.find((x) => x.id === memberId)
  if (!m) return { ok: false, error: GONE }
  const supabase = await createServerSupabase()
  const { error } = await supabase.rpc('admin_remove_member', { p_member_id: m.id })
  if (error) {
    const { code, field } = rpcFieldError(error)
    if (code === 'invalid_input' && field === 'last_admin') return { ok: false, error: 'Debe quedar al menos un administrador.' }
    if (code === 'invalid_input' && field === 'self') return { ok: false, error: 'No puedes quitarte el acceso a ti mismo.' }
    return rpcFailure('admin_remove_member', error)
  }
  refresh()
  return { ok: true, message: 'Acceso quitado.' }
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}
