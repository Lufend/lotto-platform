export type OpportunityType = 'direct' | 'inverse' | 'mixed'

const SPECIAL = new Set([33, 333, 3333, 33333, 333333, 3333333])

export function formatNumber(n: number, digits: number): string {
  return String(n).padStart(digits, '0')
}

export function extraNumbers(
  number: number,
  offsets: number[],
  type: OpportunityType,
  digits: number,
): number[] {
  if (offsets.length === 0) return []
  const out: number[] = []
  const seen: number[] = []
  const last = offsets[offsets.length - 1] + offsets[0]
  const a = offsets[0]
  const special =
    SPECIAL.has(a) && offsets.length === 2 && offsets[1] === 2 * a && digits === String(a).length

  offsets.forEach((offset, idx) => {
    const pos = idx + 1
    seen.push(offset)
    let value: number
    if (type === 'direct') {
      value = offset + number
    } else if (type === 'mixed') {
      const c = offset + number + pos
      if (String(c).length > digits) {
        if (!special || (number !== a - 1 && number !== a)) {
          const k = pos - (offset / pos - number)
          // seen[k] puede ser undefined -> NaN, que se descarta abajo
          value = (seen[k] as number | undefined)! + k
        } else {
          value = number === a - 1 ? 2 * a + 2 : a + 1
        }
      } else if (c > last) {
        value = (offsets[0] + 1) * (c - last)
      } else {
        value = c
      }
    } else {
      value = pos % 2 ? offset + (offsets[0] + 1) - number : offset + number
    }
    if (Number.isFinite(value)) out.push(value)
  })
  return out
}
