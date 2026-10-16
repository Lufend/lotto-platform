/** Tipos y parámetros de la cola de comprobantes del panel (puro: servidor y cliente). */
import type { TicketStatus } from '@/lib/admin/ticket-list'

/** closed: pendiente que se cerró solo porque el contacto ya no tenía boletos en revisión (0021). */
export type ProofStatus = 'pending' | 'approved' | 'rejected' | 'closed'

export const PROOF_STATUSES: readonly ProofStatus[] = ['pending', 'approved', 'rejected', 'closed']

export const PROOF_TAB_LABEL: Record<ProofStatus, string> = {
  pending: 'Pendientes',
  approved: 'Aprobados',
  rejected: 'Rechazados',
  closed: 'Cerrados',
}

export const PROOF_PAGE_SIZE = 20

export type ProofTicket = { number: number; sign: number; status: TicketStatus }

/** Comprobante listo para pintar (la URL firmada dura 10 min; null si no se pudo firmar). */
export type ProofView = {
  id: string
  raffle: { id: string; code: string; name: string; digits: number }
  fullName: string
  phone: string
  status: ProofStatus
  rejectReason: string | null
  createdAt: string
  tickets: ProofTicket[]
  expectedTotal: number
  file: { kind: 'image' | 'pdf'; url: string | null }
}

type RawParams = Record<string, string | string[] | undefined> | URLSearchParams

function one(sp: RawParams, key: string): string | null {
  const v = sp instanceof URLSearchParams ? sp.get(key) : sp[key]
  return (Array.isArray(v) ? v[0] : v) ?? null
}

/** `?estado=pending|approved|rejected|closed&page=` (valores inválidos → pendientes, página 1). */
export function parseProofParams(sp: RawParams): { status: ProofStatus; page: number } {
  const estado = one(sp, 'estado')
  const pageRaw = Number(one(sp, 'page'))
  return {
    status: PROOF_STATUSES.includes(estado as ProofStatus) ? (estado as ProofStatus) : 'pending',
    page: Number.isInteger(pageRaw) && pageRaw >= 1 && pageRaw <= 100_000 ? pageRaw : 1,
  }
}

/** Query string de la cola (`page` solo si > 1). */
export function proofQuery(status: ProofStatus, page = 1): string {
  const p = new URLSearchParams({ estado: status })
  if (page > 1) p.set('page', String(page))
  return `?${p.toString()}`
}

/** Tipo de archivo por la extensión de la ruta de Storage (`…/<uuid>.<ext>`). */
export function proofFileKind(path: string): 'image' | 'pdf' {
  return path.toLowerCase().endsWith('.pdf') ? 'pdf' : 'image'
}
