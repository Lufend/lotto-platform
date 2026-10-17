/** Lógica pura de la ruleta del panel (usable en cliente y servidor). */

export type WinnerSource = 'roulette' | 'lottery' | 'manual'

export type RaffleShape = { start_from: number; total_tickets: number; is_sign: boolean }

/** Número dentro del rango de la rifa y signo válido (1–12 si es por signo; 0 si no). Igual que `admin_set_winner`. */
export function validWinnerKey(r: RaffleShape, number: unknown, sign: unknown): boolean {
  if (!Number.isInteger(number) || !Number.isInteger(sign)) return false
  const n = number as number
  const s = sign as number
  if (n < r.start_from || n > r.start_from + r.total_tickets - 1) return false
  return r.is_sign ? s >= 1 && s <= 12 : s === 0
}

/** Segmentos de la rueda: los dígitos 0–9 (la rueda se detiene en el último dígito del número). */
export const WHEEL_SEGMENTS = 10
export const SEGMENT_DEG = 360 / WHEEL_SEGMENTS

/**
 * Rotación final (grados, horario) para que el segmento `digit` quede bajo el puntero (arriba),
 * partiendo de `current` y dando al menos `turns` vueltas completas. Siempre avanza.
 * El segmento i está centrado en i·36° desde arriba, así que hay que girar −i·36° (mód 360).
 */
export function targetRotation(current: number, digit: number, turns = 6): number {
  const d = ((Math.trunc(digit) % WHEEL_SEGMENTS) + WHEEL_SEGMENTS) % WHEEL_SEGMENTS
  const want = (360 - d * SEGMENT_DEG) % 360
  const base = current + turns * 360
  const mod = ((base % 360) + 360) % 360
  return base + ((want - mod + 360) % 360)
}

/** Dígito bajo el puntero para una rotación dada (inversa de `targetRotation`). */
export function digitAt(rotation: number): number {
  const r = ((rotation % 360) + 360) % 360
  return Math.round(((360 - r) % 360) / SEGMENT_DEG) % WHEEL_SEGMENTS
}
