import 'server-only'
import { createServerSupabase } from '@/lib/supabase/server'
import { logApiError } from '@/lib/api/errors'
import type { PublicRaffle } from '@/lib/public-data'

export type PanelRaffle = Pick<PublicRaffle, 'id' | 'code' | 'name' | 'is_active' | 'date_mode' | 'draw_date'> & {
  is_ready_for_sale: boolean
}

export type Dashboard = {
  total: number
  paid: number
  in_review: number
  reserved: number
  free: number
  confirmed_amount: number
  pending_amount: number
  pending_proofs: number
  by_seller: { seller_id: string | null; name: string | null; reserved: number; paid: number }[]
  by_source: { source: string | null; count: number }[]
}

/**
 * Rifas del cliente `tenantId` (filtro explícito: un usuario con membresía en varios clientes o un
 * superadmin ve por RLS rifas de otros clientes), con las no publicadas incluidas,
 * en el mismo orden que el sitio público (sorteo más reciente primero, sin fecha al final).
 * `null` si la lectura falla (ya registrado).
 */
export async function listPanelRaffles(tenantId: string): Promise<PanelRaffle[] | null> {
  const supabase = await createServerSupabase()
  const { data, error } = await supabase
    .from('raffles')
    .select('id, code, name, is_active, date_mode, draw_date, is_ready_for_sale')
    .eq('tenant_id', tenantId)
    .order('draw_date', { ascending: false, nullsFirst: false })
  if (error) {
    logApiError('admin_raffles', error)
    return null
  }
  return (data ?? []) as PanelRaffle[]
}

/** Indicadores de una rifa vía `admin_dashboard` (el vendedor solo ve lo suyo). `null` si falla. */
export async function loadDashboard(raffleId: string): Promise<Dashboard | null> {
  const supabase = await createServerSupabase()
  const { data, error } = await supabase.rpc('admin_dashboard', { p_raffle_id: raffleId })
  if (error || !data || typeof data !== 'object') {
    if (error) logApiError('admin_dashboard', error)
    return null
  }
  const d = data as Record<string, unknown>
  const n = (v: unknown) => Number(v ?? 0)
  return {
    total: n(d.total),
    paid: n(d.paid),
    in_review: n(d.in_review),
    reserved: n(d.reserved),
    free: n(d.free),
    confirmed_amount: n(d.confirmed_amount),
    pending_amount: n(d.pending_amount),
    pending_proofs: n(d.pending_proofs),
    by_seller: ((d.by_seller as Dashboard['by_seller']) ?? []).map((s) => ({
      ...s,
      reserved: n(s.reserved),
      paid: n(s.paid),
    })),
    by_source: ((d.by_source as Dashboard['by_source']) ?? []).map((s) => ({ ...s, count: n(s.count) })),
  }
}
