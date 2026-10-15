import { normalizePhone } from './phone'

/** `?q=` del verificador: solo números de boleto; un teléfono en la URL se ignora (privacidad). */
export function verifierPrefill(raw: string | undefined): string {
  const q = raw?.trim() ?? ''
  if (!/^\d+$/.test(q) || normalizePhone(q)) return ''
  return q
}

/** `?n=` del boleto digital: solo dígitos (rechaza `12abc`, `-1`, `1e3`). */
export function ticketNumberParam(raw: string | undefined): number | null {
  const v = raw?.trim() ?? ''
  if (!/^\d+$/.test(v)) return null
  const n = Number(v)
  return Number.isSafeInteger(n) ? n : null
}

/** URL externa configurada por el cliente: solo se usa si empieza con `https://`. */
export function httpsUrlOrNull(url: string | null | undefined): string | null {
  return url && /^https:\/\//i.test(url) ? url : null
}
