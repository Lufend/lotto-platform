import 'server-only'
import { createServerSupabase } from '@/lib/supabase/server'
import { rpcFilters, type TicketFilters, type TicketItem } from '@/lib/admin/ticket-list'

export type TicketsRaffle = {
  id: string
  code: string
  name: string
  digits: number
  start_from: number
  total_tickets: number
  is_sign: boolean
  max_per_reservation: number
  is_active: boolean
  is_ready_for_sale: boolean
  date_mode: 'DATE' | 'SOLD_OUT'
  draw_date: string | null
  reservation_minutes: number | null
}

const COLUMNS =
  'id, code, name, digits, start_from, total_tickets, is_sign, max_per_reservation, is_active, is_ready_for_sale, date_mode, draw_date, reservation_minutes'

function toRaffle(r: Record<string, unknown>): TicketsRaffle {
  return {
    ...(r as unknown as TicketsRaffle),
    digits: Number(r.digits),
    start_from: Number(r.start_from),
    total_tickets: Number(r.total_tickets),
    max_per_reservation: Number(r.max_per_reservation),
    reservation_minutes: r.reservation_minutes == null ? null : Number(r.reservation_minutes),
  }
}

/** Rifas del cliente (filtradas por `tenantId`: un superadmin ve todas por RLS), sorteo más reciente primero. */
export async function listTicketsRaffles(tenantId: string): Promise<TicketsRaffle[]> {
  const supabase = await createServerSupabase()
  const { data, error } = await supabase
    .from('raffles')
    .select(COLUMNS)
    .eq('tenant_id', tenantId)
    .order('draw_date', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
  if (error) throw new Error(`No se pudieron leer las rifas: ${error.code ?? 'error'}`)
  return ((data ?? []) as Record<string, unknown>[]).map(toRaffle)
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Rifa del cliente por id, o null si no existe o es de otro cliente. */
export async function getTicketsRaffle(tenantId: string, raffleId: string): Promise<TicketsRaffle | null> {
  if (!UUID.test(raffleId)) return null
  const supabase = await createServerSupabase()
  const { data, error } = await supabase.from('raffles').select(COLUMNS).eq('id', raffleId).eq('tenant_id', tenantId).maybeSingle()
  if (error) throw new Error(`No se pudo leer la rifa: ${error.code ?? 'error'}`)
  return data ? toRaffle(data as Record<string, unknown>) : null
}

/** Rifa del cliente por código (sin distinguir mayúsculas), o null. */
export async function getTicketsRaffleByCode(tenantId: string, code: string): Promise<TicketsRaffle | null> {
  const raffles = await listTicketsRaffles(tenantId)
  const c = code.toLowerCase()
  return raffles.find((r) => r.code.toLowerCase() === c) ?? null
}

export type TicketPage = { items: TicketItem[]; total: number }

/** Una página de `admin_list_tickets` (sesión del usuario: el vendedor solo ve lo suyo). */
export async function listTickets(raffleId: string, filters: TicketFilters, offset: number, limit: number): Promise<TicketPage> {
  const supabase = await createServerSupabase()
  return fetchTicketPage(supabase, raffleId, filters, offset, limit)
}

type SessionClient = Awaited<ReturnType<typeof createServerSupabase>>

/**
 * Una página de la exportación (`admin_export_tickets`): boletos después de `after` en orden
 * (number, sign), sin conteo. `after` null = primera página. `before` (opcional): solo números menores
 * (cota exclusiva; la ruta recorre tramos en paralelo).
 */
export async function fetchExportPage(
  supabase: SessionClient,
  raffleId: string,
  filters: TicketFilters,
  after: { number: number; sign: number } | null,
  limit: number,
  before?: number,
): Promise<TicketItem[]> {
  const { data, error } = await supabase.rpc('admin_export_tickets', {
    p_raffle_id: raffleId,
    p_filters: before === undefined ? rpcFilters(filters) : { ...rpcFilters(filters), before_number: String(before) },
    p_after_number: after?.number ?? null,
    p_after_sign: after?.sign ?? null,
    p_limit: limit,
  })
  if (error) throw Object.assign(new Error('admin_export_tickets'), { code: error.code, message: error.message })
  const d = (data ?? {}) as { items?: TicketItem[] }
  return (d.items ?? []).map((t) => ({ ...t, number: Number(t.number), sign: Number(t.sign) }))
}

export async function fetchTicketPage(
  supabase: SessionClient,
  raffleId: string,
  filters: TicketFilters,
  offset: number,
  limit: number,
): Promise<TicketPage> {
  const { data, error } = await supabase.rpc('admin_list_tickets', {
    p_raffle_id: raffleId,
    p_filters: rpcFilters(filters),
    p_offset: offset,
    p_limit: limit,
  })
  if (error) throw Object.assign(new Error('admin_list_tickets'), { code: error.code, message: error.message })
  const d = (data ?? {}) as { items?: TicketItem[]; total?: number }
  const items = (d.items ?? []).map((t) => ({ ...t, number: Number(t.number), sign: Number(t.sign) }))
  return { items, total: Number(d.total ?? 0) }
}
