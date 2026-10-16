/** Ayudas puras del modal de apartado (cliente). */

/** Resultado de `reserve_tickets` / `admin_manual_reserve`. */
export type ReserveResult = {
  /** null cuando la RPC no apartó nada (todo en `rejected`). */
  reservation_id: string | null
  folio: string | null
  ok: number[]
  replaced: { original: number; replacement: number }[]
  rejected: number[]
  extra_numbers: Record<string, number[]>
  total: number
  currency: string
  seller_phone: string
  previous_unpaid: { number: number }[]
}


export type ContactLookup = {
  exists: boolean
  name: string | null
  last_name: string | null
  state: string | null
  blocked: boolean
  unpaid: { raffle_code: string; number: number; sign: number | null }[]
}

/** "Tienes 1 boleto apartado sin pagar" / "Tienes N boletos apartados sin pagar". */
export function unpaidText(n: number): string {
  return n === 1 ? 'Tienes 1 boleto apartado sin pagar' : `Tienes ${n} boletos apartados sin pagar`
}

/** Apartados sin pagar de esta rifa (la búsqueda de contacto trae los de todas las rifas activas). */
export function unpaidFor(contact: Pick<ContactLookup, 'unpaid'> | null, raffleCode: string): ContactLookup['unpaid'] {
  return (contact?.unpaid ?? []).filter((u) => u.raffle_code === raffleCode)
}

/** Solo rutas internas ("/x", no "//host" ni "javascript:") para `router.push`. */
export function isInternalPath(url: string): boolean {
  return url.startsWith('/') && !url.startsWith('//') && !url.startsWith('/\\')
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/**
 * Plazo para subir el comprobante tras apartar (`raffles.reservation_minutes`; null/0 → sin plazo):
 * "Tienes 2 horas para subir tu comprobante.", "… 45 minutos …", "… 1 hora y 30 minutos …".
 */
export function payDeadlineText(minutes: number | null): string | null {
  const d = durationText(minutes)
  return d ? `Tienes ${d} para subir tu comprobante.` : null
}

/** Duración en horas y minutos ("2 horas", "1 hora y 30 minutos", "45 minutos"); null/≤ 0 → null. */
export function durationText(minutes: number | null | undefined): string | null {
  if (!minutes || minutes <= 0) return null
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return [h ? plural(h, 'hora', 'horas') : '', m ? plural(m, 'minuto', 'minutos') : ''].filter(Boolean).join(' y ')
}

/**
 * Aviso del panel antes de apartar a mano o importar: los apartados del panel siguen el plazo de pago
 * de la rifa igual que los del sitio (`reservation_minutes`; null → no vencen).
 */
export function unpaidExpiryText(minutes: number | null | undefined): string {
  const d = durationText(minutes)
  return d
    ? `Los boletos sin pagar se liberan en ${d} si no se sube comprobante.`
    : 'Los boletos sin pagar no vencen (esta rifa no tiene plazo de pago).'
}

/** Comprobante en el verificador (`lookup_tickets.proofs`): solo estado, motivo y fecha. */
export type ProofSummary = { status: 'pending' | 'approved' | 'rejected'; reject_reason: string | null; created_at: string }

export type ProofNotice = { kind: 'rejected'; reason: string } | { kind: 'pending' } | null

/**
 * Aviso del verificador según el comprobante más reciente: rechazado (motivo sin espacios ni un punto final,
 * porque el aviso agrega ". Sube uno nuevo…") o en revisión.
 */
export function latestProofNotice(proofs: readonly ProofSummary[] | null | undefined): ProofNotice {
  let latest: ProofSummary | null = null
  for (const p of proofs ?? []) if (!latest || Date.parse(p.created_at) > Date.parse(latest.created_at)) latest = p
  if (latest?.status === 'rejected') return { kind: 'rejected', reason: (latest.reject_reason ?? '').trim().replace(/\.$/, '') }
  if (latest?.status === 'pending') return { kind: 'pending' }
  return null
}

/** UUID v4: `crypto.randomUUID` si existe (contexto seguro); si no, con `getRandomValues`. */
export function newIdempotencyKey(c: Pick<Crypto, 'getRandomValues'> & { randomUUID?: () => string } = crypto): string {
  if (typeof c.randomUUID === 'function') return c.randomUUID()
  const b = c.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}
