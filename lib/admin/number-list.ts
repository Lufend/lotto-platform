/** Lista de números del apartado manual (puro). */

export const MAX_MANUAL_NUMBERS = 1000

export type NumberRange = { start_from: number; total_tickets: number }

/**
 * Interpreta "1, 5, 10-20" (separadores: comas, punto y coma, espacios o saltos de línea; rangos con `-`,
 * con o sin espacios). Quita repetidos y ordena. Fuera de rango, texto no numérico, rangos invertidos o más
 * de `MAX_MANUAL_NUMBERS` números → `errors` (en español). Si hay errores, `numbers` trae los válidos.
 */
export function parseNumberList(text: string, raffle: NumberRange): { numbers: number[]; errors: string[] } {
  const errors: string[] = []
  const set = new Set<number>()
  const first = raffle.start_from
  const last = raffle.start_from + raffle.total_tickets - 1
  const outOfRange: number[] = []
  let tooMany = false

  const add = (n: number) => {
    if (n < first || n > last) {
      outOfRange.push(n)
      return
    }
    set.add(n)
    if (set.size > MAX_MANUAL_NUMBERS) tooMany = true
  }

  const tokens = text.replace(/\s*[-–]\s*/g, '-').split(/[\s,;]+/).filter(Boolean)
  for (const tok of tokens) {
    if (tooMany) break
    let m: RegExpMatchArray | null
    if ((m = tok.match(/^(\d{1,9})$/))) {
      add(Number(m[1]))
    } else if ((m = tok.match(/^(\d{1,9})-(\d{1,9})$/))) {
      const a = Number(m[1])
      const b = Number(m[2])
      if (a > b) {
        errors.push(`Rango invertido: ${tok}.`)
        continue
      }
      if (b - a + 1 > MAX_MANUAL_NUMBERS) {
        tooMany = true
        break
      }
      for (let n = a; n <= b && !tooMany; n++) add(n)
    } else {
      errors.push(`«${tok.slice(0, 20)}» no es un número ni un rango.`)
    }
  }

  if (outOfRange.length) {
    const shown = outOfRange.slice(0, 5).join(', ') + (outOfRange.length > 5 ? '…' : '')
    errors.push(`Fuera de rango (${first}–${last}): ${shown}.`)
  }
  if (tooMany) errors.push(`Máximo ${MAX_MANUAL_NUMBERS} números por apartado.`)
  const numbers = [...set].sort((x, y) => x - y).slice(0, MAX_MANUAL_NUMBERS)
  return { numbers, errors }
}
