import 'server-only'
import { createServerSupabase } from '@/lib/supabase/server'
import {
  CONTACT_PAGE_SIZE,
  contactSearch,
  type ContactDetail,
  type ContactRow,
  type HistoryProof,
  type HistoryRaffle,
  type HistoryTicket,
} from '@/lib/admin/contact-list'
import type { MemberContext } from '@/lib/admin/session'

/** Lectura con la sesión del miembro (RLS) y siempre filtrada por su tenant (el superadmin ve todos). */
export async function listContacts(
  member: MemberContext,
  q: string,
  page: number,
): Promise<{ items: ContactRow[]; total: number }> {
  const supabase = await createServerSupabase()
  let query = supabase
    .from('contacts')
    .select('id, phone, name, last_name, state, blocked, tickets(count)', { count: 'exact' })
    .eq('tenant_id', member.tenantId)
  const s = contactSearch(q)
  if (s && 'phone' in s) query = query.eq('phone', s.phone)
  // Varias llamadas a `.or()` se combinan con AND: cada palabra en el nombre o en el apellido.
  else if (s) for (const t of s.tokens) query = query.or(`name.ilike.*${t}*,last_name.ilike.*${t}*`)
  const from = (page - 1) * CONTACT_PAGE_SIZE
  const { data, error, count } = await query
    .order('name', { ascending: true, nullsFirst: false })
    .order('id', { ascending: true })
    .range(from, from + CONTACT_PAGE_SIZE - 1)
  if (error) throw new Error(`No se pudieron leer los participantes: ${error.code ?? 'error'}`)
  type Raw = {
    id: string
    phone: string
    name: string | null
    last_name: string | null
    state: string | null
    blocked: boolean
    tickets: { count: number }[] | null
  }
  const items = ((data ?? []) as unknown as Raw[]).map((c) => ({
    id: c.id,
    phone: c.phone,
    name: c.name,
    lastName: c.last_name,
    state: c.state,
    blocked: c.blocked,
    tickets: Number(c.tickets?.[0]?.count ?? 0),
  }))
  return { items, total: count ?? 0 }
}

/** Contacto del tenant por teléfono con su historial por rifa, o null. */
export async function getContactDetail(member: MemberContext, phone: string): Promise<ContactDetail | null> {
  const supabase = await createServerSupabase()
  const { data: c, error } = await supabase
    .from('contacts')
    .select('id, phone, name, last_name, state, blocked')
    .eq('tenant_id', member.tenantId)
    .eq('phone', phone)
    .maybeSingle()
  if (error) throw new Error(`No se pudo leer el participante: ${error.code ?? 'error'}`)
  if (!c) return null

  const [t, p] = await Promise.all([
    supabase
      .from('tickets')
      .select('raffle_id, sign, number, status, paid_at, created_at, raffles(code, name, digits)')
      .eq('tenant_id', member.tenantId)
      .eq('contact_id', c.id)
      .order('number', { ascending: true })
      .limit(5000),
    supabase
      .from('payment_proofs')
      .select('id, raffle_id, status, reject_reason, created_at, raffles(code, name, digits)')
      .eq('tenant_id', member.tenantId)
      .eq('contact_id', c.id)
      .order('created_at', { ascending: false })
      .limit(500),
  ])
  if (t.error || p.error) throw new Error(`No se pudo leer el historial: ${(t.error ?? p.error)?.code ?? 'error'}`)

  type RaffleRef = { code: string; name: string; digits: number }
  const groups = new Map<string, HistoryRaffle>()
  const group = (id: string, r: RaffleRef | RaffleRef[] | null) => {
    let g = groups.get(id)
    if (!g) {
      const ref = Array.isArray(r) ? r[0] : r
      g = { raffleId: id, code: ref?.code ?? '', name: ref?.name ?? '', digits: Number(ref?.digits ?? 5), tickets: [], proofs: [] }
      groups.set(id, g)
    }
    return g
  }
  for (const row of (t.data ?? []) as unknown as {
    raffle_id: string; sign: number; number: number; status: HistoryTicket['status']
    paid_at: string | null; created_at: string; raffles: RaffleRef | RaffleRef[] | null
  }[]) {
    group(row.raffle_id, row.raffles).tickets.push({
      number: Number(row.number), sign: Number(row.sign), status: row.status, reservedAt: row.created_at, paidAt: row.paid_at,
    })
  }
  for (const row of (p.data ?? []) as unknown as {
    id: string; raffle_id: string; status: HistoryProof['status']; reject_reason: string | null
    created_at: string; raffles: RaffleRef | RaffleRef[] | null
  }[]) {
    group(row.raffle_id, row.raffles).proofs.push({
      id: row.id, status: row.status, rejectReason: row.reject_reason, createdAt: row.created_at,
    })
  }
  return {
    id: c.id,
    phone: c.phone,
    name: c.name,
    lastName: c.last_name,
    state: c.state,
    blocked: c.blocked,
    history: [...groups.values()].sort((a, b) => a.code.localeCompare(b.code)),
  }
}
