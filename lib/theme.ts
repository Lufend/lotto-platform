/** Color de marca por defecto si el cliente no tiene uno válido. */
export const DEFAULT_BRAND = '#CB3C35'

export type ThemeVars = Record<'--brand' | '--brand-contrast' | '--brand-soft', string>

/** Normaliza `#rgb`/`#rrggbb` a `#RRGGBB`; devuelve null si no es un hex válido. */
function normalizeHex(color: string): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())
  if (!m) return null
  const hex = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]
  return '#' + hex.toUpperCase()
}

/**
 * Variables CSS del tema del cliente (spec §6.1).
 * `--brand-contrast`: blanco, u oscuro si `invert` (marcas claras).
 * `--brand-soft`: el color de marca con alfa 0x1A (~10 %).
 */
export function themeVars(brandColor: string, invert: boolean): ThemeVars {
  const brand = normalizeHex(brandColor) ?? DEFAULT_BRAND
  return {
    '--brand': brand,
    '--brand-contrast': invert ? '#111111' : '#FFFFFF',
    '--brand-soft': brand + '1A',
  }
}
