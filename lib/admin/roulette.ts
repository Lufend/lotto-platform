import 'server-only'
import { createServerSupabase } from '@/lib/supabase/server'

/**
 * Lecturas de la pantalla "Ruleta y ganadores" con el cliente de sesión (RLS: admin/superadmin del
 * cliente). El nombre completo y el teléfono del titular solo se muestran en el panel.
 */

export type RouletteRaffle = {
  id: string
  code: string
  name: string
  digits: number
  start_from: number
  total_tickets: number
  is_sign: boolean
  is_active: boolean
  is_ready_for_sale: boolean
  date_mode: 'DATE' | 'SOLD_OUT'
  draw_date: string | null
  winner_ticket: string | null
  winner_name: string | null
  winner_image: string | null
}

export type Holder = { name: string; phone: string } | null

export type DrawRow = {
  id: string
  number: number
  sign: number
  holderMasked: string
  /** null si el contacto ya no existe o no se pudo leer. */
  holder: Holder
  /** true solo si el giro ya no tiene contacto (`contact_id` null: se borró). */
  contactDeleted: boolean
  createdAt: string
}

const COLUMNS =
  'id, code, name, digits, start_from, total_tickets, is_sign, is_active, is_ready_for_sale, date_mode, draw_date, winner_ticket, winner_name, winner_image'

type SessionClient = Awaited<ReturnType<typeof createServerSupabase>>

function toRaffle(r: Record<string, unknown>): RouletteRaffle {
  return {
    ...(r as unknown as RouletteRaffle),
    digits: Number(r.digits),
    start_from: Number(r.start_from),
    total_tickets: Number(r.total_tickets),
  }
}

/** Rifas del cliente (sorteo más reciente primero) con su ganador actual. */
export async function listRouletteRaffles(tenantId: string): Promise<RouletteRaffle[]> {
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
export async function getRouletteRaffle(tenantId: string, raffleId: string): Promise<RouletteRaffle | null> {
  if (!UUID.test(raffleId)) return null
  const supabase = await createServerSupabase()
  const { data, error } = await supabase.from('raffles').select(COLUMNS).eq('id', raffleId).eq('tenant_id', tenantId).maybeSingle()
  if (error) throw new Error(`No se pudo leer la rifa: ${error.code ?? 'error'}`)
  return data ? toRaffle(data as Record<string, unknown>) : null
}

const fullName = (c: { name: string | null; last_name: string | null }) =>
  [c.name, c.last_name].map((s) => (s ?? '').trim()).filter(Boolean).join(' ')

/** Nombre completo y teléfono de cada contacto (los que ya no existen no aparecen). */
export async function readHolders(supabase: SessionClient, tenantId: string, ids: string[]): Promise<Map<string, NonNullable<Holder>>> {
  const out = new Map<string, NonNullable<Holder>>()
  const unique = [...new Set(ids.filter(Boolean))]
  if (unique.length === 0) return out
  const { data, error } = await supabase.from('contacts').select('id, name, last_name, phone').eq('tenant_id', tenantId).in('id', unique)
  if (error) throw new Error(`No se pudieron leer los contactos: ${error.code ?? 'error'}`)
  for (const c of (data ?? []) as { id: string; name: string | null; last_name: string | null; phone: string }[]) {
    out.set(c.id, { name: fullName(c) || 'Sin nombre', phone: c.phone })
  }
  return out
}

/**
 * Titular (completo) del boleto de un giro. `contactDeleted` solo si el giro ya no tiene contacto
 * (`contact_id` null). Un error de lectura se lanza (no se confunde con "contacto eliminado").
 */
export async function readDrawHolder(tenantId: string, drawId: string): Promise<{ holder: Holder; contactDeleted: boolean }> {
  const supabase = await createServerSupabase()
  const { data, error } = await supabase.from('roulette_draws').select('contact_id').eq('tenant_id', tenantId).eq('id', drawId).maybeSingle()
  if (error) throw new Error(`No se pudo leer el giro: ${error.code ?? 'error'}`)
  const contactId = (data as { contact_id: string | null } | null)?.contact_id
  if (!contactId) return { holder: null, contactDeleted: true }
  return { holder: (await readHolders(supabase, tenantId, [contactId])).get(contactId) ?? null, contactDeleted: false }
}

/** Últimos giros de la rifa (más reciente primero) con el titular completo cuando el contacto existe. */
export async function listDraws(tenantId: string, raffleId: string, limit = 50): Promise<DrawRow[]> {
  const supabase = await createServerSupabase()
  const { data, error } = await supabase
    .from('roulette_draws')
    .select('id, number, sign, contact_id, holder_masked, created_at')
    .eq('tenant_id', tenantId)
    .eq('raffle_id', raffleId)
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) throw new Error(`No se pudo leer el historial: ${error.code ?? 'error'}`)
  const rows = (data ?? []) as { id: string; number: number; sign: number; contact_id: string | null; holder_masked: string; created_at: string }[]
  const holders = await readHolders(supabase, tenantId, rows.map((r) => r.contact_id ?? ''))
  return rows.map((r) => ({
    id: r.id,
    number: Number(r.number),
    sign: Number(r.sign),
    holderMasked: r.holder_masked,
    holder: r.contact_id ? (holders.get(r.contact_id) ?? null) : null,
    contactDeleted: r.contact_id === null,
    createdAt: r.created_at,
  }))
}

export type TicketLookup = { status: 'paid' | 'reserved' | 'in_review' | null; holder: Holder }

/** Estado y titular de un boleto (número + signo); `status` null = nadie lo tiene. */
export async function lookupTicket(tenantId: string, raffleId: string, number: number, sign: number): Promise<TicketLookup> {
  const supabase = await createServerSupabase()
  const { data, error } = await supabase
    .from('tickets')
    .select('status, contact_id')
    .eq('tenant_id', tenantId)
    .eq('raffle_id', raffleId)
    .eq('number', number)
    .eq('sign', sign)
    .maybeSingle()
  if (error) throw new Error(`No se pudo leer el boleto: ${error.code ?? 'error'}`)
  if (!data) return { status: null, holder: null }
  const t = data as { status: TicketLookup['status']; contact_id: string }
  const holders = await readHolders(supabase, tenantId, [t.contact_id])
  return { status: t.status, holder: holders.get(t.contact_id) ?? null }
}
