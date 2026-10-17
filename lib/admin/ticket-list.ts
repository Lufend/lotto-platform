/** Tipos y filtros de la lista de boletos del panel (puro: servidor y cliente). */

export type TicketStatus = 'reserved' | 'in_review' | 'paid'
export type TicketSource = 't' | 'f' | 'n' | 'v'

/** Fila de `admin_list_tickets`. */
export type TicketItem = {
  number: number
  sign: number
  status: TicketStatus
  name: string | null
  last_name: string | null
  phone: string
  state: string | null
  seller_id: string | null
  seller_name: string | null
  source: string | null
  folio: string | null
  reserved_at: string | null
  paid_at: string | null
  admin_comment: string | null
  extra_numbers: number[] | null
  reservation_id: string
  contact_id: string
}

export type TicketKey = { number: number; sign: number }

export const STATUS_LABEL: Record<TicketStatus, string> = {
  reserved: 'Apartado',
  in_review: 'En revisión',
  paid: 'Pagado',
}

export const PAGE_SIZE = 50
/** Filas por llamada de `admin_export_tickets` (p_limit 1–1000; paginación por llave number, sign). */
export const EXPORT_PAGE_SIZE = 1000
/** Tramos de la exportación descargados a la vez (cada uno ≈ 25 000 boletos en memoria como máximo). */
export const EXPORT_CONCURRENCY = 4
/** Filas por llamada a la acción de importación. */
export const IMPORT_CHUNK = 500

export type TicketFilters = {
  status: TicketStatus | null
  seller: string | null
  source: TicketSource | null
  q: string | null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const STATUSES = new Set<string>(['reserved', 'in_review', 'paid'])
const SOURCES = new Set<string>(['t', 'f', 'n', 'v'])

type RawParams = Record<string, string | string[] | undefined> | URLSearchParams

function one(sp: RawParams, key: string): string | null {
  const v = sp instanceof URLSearchParams ? sp.get(key) : sp[key]
  const s = Array.isArray(v) ? v[0] : v
  return typeof s === 'string' ? s : null
}

/**
 * Filtros de la URL (`?status=&seller=&source=&q=&page=`). Los valores inválidos se ignoran
 * (no llegan a la RPC, que respondería `invalid_input`). `page` ≥ 1.
 */
export function parseTicketParams(sp: RawParams): { filters: TicketFilters; page: number; rifa: string | null } {
  const status = one(sp, 'status')
  const seller = one(sp, 'seller')
  const source = one(sp, 'source')
  const q = one(sp, 'q')?.trim().slice(0, 100) || null
  const pageRaw = Number(one(sp, 'page'))
  const page = Number.isInteger(pageRaw) && pageRaw >= 1 && pageRaw <= 100_000 ? pageRaw : 1
  return {
    filters: {
      status: status && STATUSES.has(status) ? (status as TicketStatus) : null,
      seller: seller && UUID.test(seller) ? seller : null,
      source: source && SOURCES.has(source) ? (source as TicketSource) : null,
      q,
    },
    page,
    rifa: one(sp, 'rifa')?.trim() || null,
  }
}

/** Query string de la lista (sin valores vacíos; `page` solo si > 1). */
export function ticketQuery(rifa: string, filters: TicketFilters, page = 1): string {
  const p = new URLSearchParams()
  p.set('rifa', rifa)
  if (filters.status) p.set('status', filters.status)
  if (filters.seller) p.set('seller', filters.seller)
  if (filters.source) p.set('source', filters.source)
  if (filters.q) p.set('q', filters.q)
  if (page > 1) p.set('page', String(page))
  return p.toString()
}

/** Filtros en el formato de `p_filters` de `admin_list_tickets`. */
export function rpcFilters(f: TicketFilters): Record<string, string> {
  const out: Record<string, string> = {}
  if (f.status) out.status = f.status
  if (f.seller) out.seller_id = f.seller
  if (f.source) out.source = f.source
  if (f.q) out.q = f.q
  return out
}
