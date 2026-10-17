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

/** Máximo de palabras de una búsqueda por nombre (las demás se ignoran). */
export const MAX_SEARCH_TOKENS = 5

/** Escapa la barra invertida, `%` y `_` para usar `s` literal en un patrón ILIKE (escape por defecto de ILIKE). */
export function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`)
}

/** Quita acentos y diéresis (`PÉREZ` → `PEREZ`, `ñ` → `n`), como `unaccent` en la columna `contacts.search_name`. */
export function stripAccents(s: string): string {
  return s.normalize('NFD').replace(/\p{M}+/gu, '').normalize('NFC')
}

/**
 * Búsqueda: un teléfono válido → coincidencia exacta; si no, palabras para nombre/apellido. Cada palabra debe
 * aparecer en el nombre o en el apellido (AND entre palabras): "juan pérez" encuentra a JUAN PÉREZ aunque estén
 * en columnas distintas. Sin acentos: las palabras se comparan con `contacts.search_name` (nombre y apellido con
 * `unaccent`, 0031), así "perez" encuentra a PÉREZ. Las palabras salen escapadas para ILIKE (`50%` busca "50%",
 * no "50…"). Se quitan los separadores de la sintaxis de filtros de PostgREST (`,()"`) y `*` (comodín de PostgREST).
 */
export function contactSearch(q: string): { phone: string } | { tokens: string[] } | null {
  if (!q) return null
  const phone = normalizePhone(q)
  if (phone) return { phone }
  const words = [...new Set(stripAccents(q).replace(/[,()"*]/g, ' ').trim().split(/\s+/).filter(Boolean))]
  return words.length ? { tokens: words.slice(0, MAX_SEARCH_TOKENS).map(escapeLike) } : null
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
