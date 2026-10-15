/** Ayudas puras del modal de apartado (cliente). */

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

/** Solo enlaces de WhatsApp (https://api.whatsapp.com/…) para la redirección automática. */
export function isWhatsAppUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && u.hostname === 'api.whatsapp.com'
  } catch {
    return false
  }
}

/** Solo rutas internas ("/x", no "//host" ni "javascript:") para `router.push`. */
export function isInternalPath(url: string): boolean {
  return url.startsWith('/') && !url.startsWith('//') && !url.startsWith('/\\')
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
