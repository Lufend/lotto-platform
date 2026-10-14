export const SIGNS: readonly string[] = [
  'Aries', 'Tauro', 'Géminis', 'Cáncer', 'Leo', 'Virgo',
  'Libra', 'Escorpio', 'Sagitario', 'Capricornio', 'Acuario', 'Piscis',
]

export function signName(sign: number | null): string | null {
  if (sign == null || !Number.isInteger(sign) || sign < 1 || sign > 12) return null
  return SIGNS[sign - 1]
}
