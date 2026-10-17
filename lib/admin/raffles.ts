import 'server-only'
import { createServerSupabase } from '@/lib/supabase/server'
import { getTenantConfig } from '@/lib/public-data'
import { logApiError } from '@/lib/api/errors'
import { DEFAULT_TIME_ZONE } from '@/lib/domain/dates'
import type { RaffleInput } from '@/lib/admin/schemas'

/** Columnas editables de `raffles` (las mismas claves que acepta `admin_upsert_raffle`, sin currency). */
export const EDITABLE_COLUMNS = [
  'code', 'name', 'title', 'total_tickets', 'digits', 'start_from', 'draw_date', 'date_mode', 'is_active',
  'is_ready_for_sale', 'opportunity_type', 'opportunity_offsets', 'is_sign', 'is_free', 'reservation_minutes',
  'show_taken', 'max_per_reservation', 'prize_images', 'ticket_prize_image', 'prize_html',
  'reserved_ticket_message', 'extra_message', 'reminder_1', 'reminder_2',
] as const satisfies readonly (keyof RaffleInput)[]

export type RaffleListRow = {
  id: string
  code: string
  name: string
  draw_date: string | null
  date_mode: 'DATE' | 'SOLD_OUT'
  is_active: boolean
  is_ready_for_sale: boolean
  total_tickets: number
  sold: number | null
}

export type SellerOption = { id: string; name: string; in_rotation: boolean }

export type RaffleEditorData = {
  raffle: RaffleInput & { id: string }
  hasTickets: boolean
  sellers: SellerOption[]
  timeZone: string
}

/**
 * Rifas del cliente para la lista del panel (incluye ocultas), sorteo más reciente primero,
 * con boletos vendidos (pagados) de todas en una sola llamada (`admin_raffle_sold_counts`).
 * `null` si la lectura de rifas falla (ya registrado); `sold` null si fallan los conteos.
 */
export async function listTenantRaffles(tenantId: string): Promise<RaffleListRow[] | null> {
  const supabase = await createServerSupabase()
  const [list, counts] = await Promise.all([
    supabase
      .from('raffles')
      .select('id, code, name, draw_date, date_mode, is_active, is_ready_for_sale, total_tickets')
      .eq('tenant_id', tenantId)
      .order('draw_date', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false }),
    supabase.rpc('admin_raffle_sold_counts', { p_tenant_id: tenantId }),
  ])
  if (list.error) {
    logApiError('admin_raffles_list', list.error)
    return null
  }
  if (counts.error) logApiError('admin_raffles_sold', counts.error)
  const sold = new Map(
    ((counts.data ?? []) as { raffle_id: string; sold: number | string }[]).map((c) => [c.raffle_id, Number(c.sold)]),
  )
  const rows = (list.data ?? []) as Omit<RaffleListRow, 'sold'>[]
  return rows.map((r) => ({ ...r, sold: counts.error ? null : (sold.get(r.id) ?? 0) }))
}

/** Vendedores del cliente (para asignarlos a la rifa). */
export async function listTenantSellers(tenantId: string): Promise<SellerOption[]> {
  const supabase = await createServerSupabase()
  const { data, error } = await supabase
    .from('sellers')
    .select('id, name, in_rotation, sort_order')
    .eq('tenant_id', tenantId)
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true })
  if (error) throw new Error(`No se pudieron leer los vendedores: ${error.code ?? 'error'}`)
  return (data ?? []).map(({ id, name, in_rotation }) => ({ id, name, in_rotation }))
}

/** Zona horaria del cliente para fecha/hora del sorteo (settings) o CDMX. */
export async function tenantTimeZone(tenantId: string): Promise<string> {
  const config = await getTenantConfig(tenantId)
  return config.settings.reservation_date_timezone ?? DEFAULT_TIME_ZONE
}

/** true si la rifa ya tiene algún boleto (apartado, en revisión o pagado). */
export async function raffleHasTickets(tenantId: string, raffleId: string): Promise<boolean> {
  const supabase = await createServerSupabase()
  const { data, error } = await supabase.from('tickets').select('number').eq('tenant_id', tenantId).eq('raffle_id', raffleId).limit(1)
  if (error) throw new Error(`No se pudieron leer los boletos: ${error.code ?? 'error'}`)
  return (data ?? []).length > 0
}

/** Ids de vendedores asignados a la rifa. */
export async function raffleSellerIds(tenantId: string, raffleId: string): Promise<string[]> {
  const supabase = await createServerSupabase()
  const { data, error } = await supabase.from('raffle_sellers').select('seller_id').eq('tenant_id', tenantId).eq('raffle_id', raffleId)
  if (error) throw new Error(`No se pudieron leer los vendedores de la rifa: ${error.code ?? 'error'}`)
  return (data ?? []).map((r) => r.seller_id as string)
}

/** Datos del editor de una rifa del cliente; null si no existe (o es de otro cliente). */
export async function loadRaffleEditor(tenantId: string, raffleId: string): Promise<RaffleEditorData | null> {
  if (!/^[0-9a-f-]{36}$/i.test(raffleId)) return null
  const supabase = await createServerSupabase()
  const { data, error } = await supabase
    .from('raffles')
    .select(['id', ...EDITABLE_COLUMNS].join(', '))
    .eq('id', raffleId)
    .eq('tenant_id', tenantId)
    .maybeSingle()
  if (error) throw new Error(`No se pudo leer la rifa: ${error.code ?? 'error'}`)
  if (!data) return null
  const row = data as unknown as Record<string, unknown>

  const [pk, sellerIds, sellers, hasTickets, timeZone] = await Promise.all([
    supabase.from('raffle_price_packages').select('qty, total').eq('tenant_id', tenantId).eq('raffle_id', raffleId).order('qty'),
    raffleSellerIds(tenantId, raffleId),
    listTenantSellers(tenantId),
    raffleHasTickets(tenantId, raffleId),
    tenantTimeZone(tenantId),
  ])
  if (pk.error) throw new Error(`No se pudieron leer los paquetes: ${pk.error.code ?? 'error'}`)

  const raffle = {
    ...(row as unknown as RaffleInput & { id: string }),
    total_tickets: Number(row.total_tickets),
    digits: Number(row.digits),
    start_from: Number(row.start_from),
    opportunity_offsets: ((row.opportunity_offsets as number[] | null) ?? []).map(Number),
    prize_images: (row.prize_images as string[] | null) ?? [],
    packages: (pk.data ?? []).map((p) => ({ qty: Number(p.qty), total: Number(p.total) })),
    seller_ids: sellerIds,
  }
  return { raffle, hasTickets, sellers, timeZone }
}
