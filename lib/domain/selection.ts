import { priceFor, type PricePackage } from './pricing'
import { extraNumbers, type OpportunityType } from './opportunities'

/** Números seleccionados en orden de selección (sin duplicados). */
export type Selection = number[]

export type SelectionRaffle = {
  is_free: boolean
  max_per_reservation: number
  opportunity_type: OpportunityType
  opportunity_offsets: number[]
  digits: number
}

export type SelectionSummary = {
  count: number
  total: number
  unitPrice: number
  extras: Record<number, number[]>
}

/** Tope de boletos por apartado: 1 en rifas gratis; si no, `max_per_reservation`. */
export function maxSelectable(r: Pick<SelectionRaffle, 'is_free' | 'max_per_reservation'>): number {
  return r.is_free ? 1 : Math.max(1, r.max_per_reservation)
}

/** Agrega o quita `n`. Al llegar a `max` no agrega (con `max` 1 reemplaza el número elegido). */
export function toggle(sel: Selection, n: number, max: number): Selection {
  if (sel.includes(n)) return sel.filter((x) => x !== n)
  if (max <= 1) return [n]
  if (sel.length >= max) return sel
  return [...sel, n]
}

/** Agrega `nums` en orden, sin duplicados, hasta `max`. */
export function addMany(sel: Selection, nums: number[], max: number): Selection {
  const out = [...sel]
  const seen = new Set(sel)
  for (const n of nums) {
    if (out.length >= max) break
    if (seen.has(n)) continue
    seen.add(n)
    out.push(n)
  }
  return out
}

/** Conteo, precio por paquetes (0 si es gratis) y oportunidades de cada número. */
export function summary(sel: Selection, packages: PricePackage[], raffle: SelectionRaffle): SelectionSummary {
  const count = sel.length
  const price = raffle.is_free || count === 0 ? { total: 0, unitPrice: 0 } : priceFor(packages, count)
  const extras: Record<number, number[]> = {}
  if (raffle.opportunity_offsets.length > 0) {
    for (const n of sel) extras[n] = extraNumbers(n, raffle.opportunity_offsets, raffle.opportunity_type, raffle.digits)
  }
  return { count, total: price.total, unitPrice: price.unitPrice, extras }
}

/** "$59", "$1,003", "$12.5" (sin decimales si es entero). */
export function formatMoney(n: number): string {
  return `$${n.toLocaleString('es-MX', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
}

/** "1 BOLETO POR $59", "5 BOLETOS POR $295"; rifas gratis: "1 BOLETO GRATIS". */
export function priceLine(count: number, total: number, isFree: boolean): string {
  const noun = count === 1 ? 'BOLETO' : 'BOLETOS'
  return isFree ? `${count} ${noun} GRATIS` : `${count} ${noun} POR ${formatMoney(total)}`
}
