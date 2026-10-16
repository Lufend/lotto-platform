/** Parámetros y tipos de la lista de participantes del panel (puro: servidor y cliente). */
import { normalizePhone } from '@/lib/domain/phone'

export const CONTACT_PAGE_SIZE = 50

type RawParams = Record<string, string | string[] | undefined> | URLSearchParams

function one(sp: RawParams, key: string): string | null {
  const v = sp instanceof URLSearchParams ? sp.get(key) : sp[key]
  const s = Array.isArray(v) ? v[0] : v
  return typeof s === 'string' ? s : null
}

/** `?q=&page=` (q recortada a 60; página inválida → 1). */
export function parseContactParams(sp: RawParams): { q: string; page: number } {
  const q = (one(sp, 'q') ?? '').trim().slice(0, 60)
  const pageRaw = Number(one(sp, 'page'))
  return { q, page: Number.isInteger(pageRaw) && pageRaw >= 1 && pageRaw <= 100_000 ? pageRaw : 1 }
}

export function contactQuery(q: string, page = 1): string {
  const p = new URLSearchParams()
  if (q) p.set('q', q)
  if (page > 1) p.set('page', String(page))
  const s = p.toString()
  return s ? `?${s}` : ''
}

/** Búsqueda: un teléfono válido → coincidencia exacta; si no, texto para nombre/apellido. */
export function contactSearch(q: string): { phone: string } | { text: string } | null {
  if (!q) return null
  const phone = normalizePhone(q)
  if (phone) return { phone }
  // Sin comodines ni separadores de la sintaxis de filtros de PostgREST.
  const text = q.replace(/[%_\\,()"*]/g, ' ').replace(/\s+/g, ' ').trim()
  return text ? { text } : null
}

export type ContactRow = {
  id: string
  phone: string
  name: string | null
  lastName: string | null
  state: string | null
  blocked: boolean
  tickets: number
}

export type HistoryTicket = { number: number; sign: number; status: 'reserved' | 'in_review' | 'paid'; reservedAt: string; paidAt: string | null }
export type HistoryProof = { id: string; status: 'pending' | 'approved' | 'rejected' | 'closed'; rejectReason: string | null; createdAt: string }
export type HistoryRaffle = {
  raffleId: string
  code: string
  name: string
  digits: number
  tickets: HistoryTicket[]
  proofs: HistoryProof[]
}

export type ContactDetail = {
  id: string
  phone: string
  name: string | null
  lastName: string | null
  state: string | null
  blocked: boolean
  history: HistoryRaffle[]
}
