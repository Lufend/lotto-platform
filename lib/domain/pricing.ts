export type PricePackage = { qty: number; total: number }

export function parseMoney(text: string | number | null | undefined): number | null {
  if (typeof text === 'number') return Number.isFinite(text) ? text : null
  if (text == null) return null
  const groups = String(text).match(/[\d.,]+/g)
  if (!groups) return null
  const n = parseFloat(groups[groups.length - 1].replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}

export function priceFor(
  packages: PricePackage[],
  qty: number,
): { qty: number; total: number; unitPrice: number } {
  if (!Number.isFinite(qty) || qty <= 0) return { qty: 0, total: 0, unitPrice: 0 }

  const best = new Map<number, number>()
  for (const p of packages) {
    if (!(p.qty > 0)) continue
    const prev = best.get(p.qty)
    if (prev === undefined || p.total < prev) best.set(p.qty, p.total)
  }
  const sorted = [...best.entries()]
    .map(([q, total]) => ({ qty: q, total }))
    .sort((a, b) => b.qty - a.qty)
  if (sorted.length === 0) return { qty, total: 0, unitPrice: 0 }

  let rem = qty
  let total = 0
  for (const p of sorted) {
    const n = Math.floor(rem / p.qty)
    if (n > 0) {
      total += n * p.total
      rem -= n * p.qty
    }
  }
  if (rem > 0) {
    const one = best.get(1)
    const smallest = sorted[sorted.length - 1]
    total += rem * (one !== undefined ? one : smallest.total / smallest.qty)
  }
  total = Number(total.toFixed(2))
  return { qty, total, unitPrice: Number((total / qty).toFixed(2)) }
}
