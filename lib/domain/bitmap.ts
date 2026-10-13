export function encodeBitmap(taken: Iterable<number>, startFrom: number, total: number): Uint8Array {
  const bits = new Uint8Array(Math.ceil(total / 8))
  for (const n of taken) {
    const i = n - startFrom
    if (i < 0 || i >= total) continue
    bits[i >> 3] |= 1 << (i & 7)
  }
  return bits
}

export function isTaken(bits: Uint8Array, n: number, startFrom: number): boolean {
  const i = n - startFrom
  if (i < 0 || (i >> 3) >= bits.length) return false
  return (bits[i >> 3] & (1 << (i & 7))) !== 0
}

export function countTaken(bits: Uint8Array): number {
  let c = 0
  for (let v of bits) {
    while (v) {
      v &= v - 1
      c++
    }
  }
  return c
}

export function bitmapFromBase64(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}
