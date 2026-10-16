import 'server-only'
import { createServerSupabase } from '@/lib/supabase/server'
import { TENANT_PAGE_SIZE, type TenantStatusFilter } from '@/lib/super/tenant-form'

/*
 * Lecturas de la plataforma con el cliente de SESIÓN: cada `super_*` verifica `is_superadmin()` en la
 * base (forbidden si no). Llamar después de `requireSuperadmin()`.
 */

export type TenantDomain = { id: string; domain: string; is_primary: boolean; verified_at: string | null }

export type TenantListItem = {
  id: string
  slug: string
  name: string
  status: 'active' | 'suspended'
  domains: TenantDomain[]
  raffles: number
  tickets_paid: number
  tickets_reserved: number
  created_at: string
}

export type PlatformMetrics = {
  tenants_active: number
  tenants_suspended: number
  raffles_active: number
  tickets_paid: number
  tickets_reserved: number
  proofs_pending: number
  money_confirmed: number
}

/** Página de clientes (`super_list_tenants`). Lanza si la RPC falla. */
export async function listTenants(q: string, status: TenantStatusFilter, page: number): Promise<{ items: TenantListItem[]; total: number }> {
  const supabase = await createServerSupabase()
  const { data, error } = await supabase.rpc('super_list_tenants', {
    p_q: q || null,
    p_status: status || null,
    p_offset: (page - 1) * TENANT_PAGE_SIZE,
    p_limit: TENANT_PAGE_SIZE,
  })
  if (error) throw error
  const out = data as { items: TenantListItem[]; total: number }
  return { items: out.items ?? [], total: Number(out.total ?? 0) }
}

/** Métricas globales (`super_metrics`). Lanza si la RPC falla. */
export async function getPlatformMetrics(): Promise<PlatformMetrics> {
  const supabase = await createServerSupabase()
  const { data, error } = await supabase.rpc('super_metrics')
  if (error) throw error
  const m = data as Record<keyof PlatformMetrics, number | string>
  return {
    tenants_active: Number(m.tenants_active),
    tenants_suspended: Number(m.tenants_suspended),
    raffles_active: Number(m.raffles_active),
    tickets_paid: Number(m.tickets_paid),
    tickets_reserved: Number(m.tickets_reserved),
    proofs_pending: Number(m.proofs_pending),
    money_confirmed: Number(m.money_confirmed),
  }
}

export type TenantMember = {
  id: string
  user_id: string
  role: 'admin' | 'seller'
  email: string | null
  seller_name: string | null
  status: 'invited' | 'active'
  created_at: string
}

export type TenantMetrics = {
  raffles: number
  raffles_active: number
  tickets_paid: number
  tickets_reserved: number
  proofs_pending: number
  money_confirmed: number
}

export type TenantDetail = {
  id: string
  slug: string
  name: string
  status: 'active' | 'suspended'
  brand_color: string | null
  created_at: string
  domains: TenantDomain[]
  metrics: TenantMetrics
  members: TenantMember[]
}

/** Detalle de un cliente (`super_get_tenant`, 0025) o null si no existe. Lanza si la RPC falla por otra causa. */
export async function getTenantDetail(tenantId: string): Promise<TenantDetail | null> {
  const supabase = await createServerSupabase()
  const { data, error } = await supabase.rpc('super_get_tenant', { p_tenant_id: tenantId })
  if (error) {
    if (error.message === 'not_found') return null
    throw error
  }
  const t = data as TenantDetail & { metrics: Record<keyof TenantMetrics, number | string> }
  const m = t.metrics
  return {
    ...t,
    domains: t.domains ?? [],
    members: t.members ?? [],
    metrics: {
      raffles: Number(m.raffles),
      raffles_active: Number(m.raffles_active),
      tickets_paid: Number(m.tickets_paid),
      tickets_reserved: Number(m.tickets_reserved),
      proofs_pending: Number(m.proofs_pending),
      money_confirmed: Number(m.money_confirmed),
    },
  }
}
