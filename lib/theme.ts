/** Color de marca por defecto si el cliente no tiene uno válido. */
export const DEFAULT_BRAND = '#CB3C35'

export type ThemeVars = Record<'--brand' | '--brand-contrast' | '--brand-soft' | '--brand-text', string>

/** Texto neutro oscuro para marcas que no contrastan con blanco (Tailwind neutral-900). */
export const NEUTRAL_TEXT = '#171717'

/** Normaliza `#rgb`/`#rrggbb` a `#RRGGBB`; devuelve null si no es un hex válido. */
export function normalizeHex(color: string): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())
  if (!m) return null
  const hex = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]
  return '#' + hex.toUpperCase()
}

/**
 * Variables CSS del tema del cliente (spec §6.1).
 * `--brand-contrast`: blanco, u oscuro si `invert` (marcas claras).
 * `--brand-soft`: el color de marca con alfa 0x1A (~10 %).
 * `--brand-text`: color para textos sobre blanco: la marca si contrasta ≥ 3:1 con blanco; si no, neutro oscuro.
 */
export function themeVars(brandColor: string, invert: boolean): ThemeVars {
  const brand = normalizeHex(brandColor) ?? DEFAULT_BRAND
  return {
    '--brand': brand,
    '--brand-contrast': invert ? '#111111' : '#FFFFFF',
    '--brand-soft': brand + '1A',
    '--brand-text': brandReadableOnWhite(brand) ? brand : NEUTRAL_TEXT,
  }
}

/** Luminancia relativa WCAG 2.x de un color hex (0 = negro, 1 = blanco); null si no es hex. */
export function relativeLuminance(color: string): number | null {
  const hex = normalizeHex(color)
  if (!hex) return null
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** Razón de contraste WCAG entre dos colores hex (1–21); null si alguno no es hex. */
export function contrastRatio(a: string, b: string): number | null {
  const la = relativeLuminance(a)
  const lb = relativeLuminance(b)
  if (la === null || lb === null) return null
  const [hi, lo] = la > lb ? [la, lb] : [lb, la]
  return (hi + 0.05) / (lo + 0.05)
}

/** Contraste mínimo del color de marca con texto blanco (WCAG AA para texto grande / UI). */
export const MIN_BRAND_CONTRAST = 3

/** ¿El color de marca se lee como texto sobre blanco (contraste ≥ 3:1)? Color no válido → false. */
export function brandReadableOnWhite(color: string): boolean {
  const ratio = contrastRatio(color, '#FFFFFF')
  return ratio !== null && ratio >= MIN_BRAND_CONTRAST
}

export const LIGHT_BRAND_WARNING = "El color es muy claro para texto sobre blanco; activa 'Texto oscuro'."

/**
 * Advertencia si el texto blanco sobre el color de marca no llega a 3:1 (no bloquea el guardado).
 * Con "texto oscuro" activado no aplica. Color no válido → null (lo reporta el esquema).
 */
export function brandContrastWarning(color: string, invert = false): string | null {
  if (invert) return null
  const ratio = contrastRatio(color, '#FFFFFF')
  return ratio !== null && ratio < MIN_BRAND_CONTRAST ? LIGHT_BRAND_WARNING : null
}

/** Contraste mínimo de texto de tamaño normal (WCAG 2.x AA). */
export const MIN_TEXT_CONTRAST = 4.5

/** `--brand-soft` (la marca con alfa 0x1A) pintado sobre `base` (blanco por defecto), como hex opaco. */
export function softOn(brand: string, base = '#FFFFFF'): string {
  const hex = normalizeHex(brand) ?? DEFAULT_BRAND
  const under = normalizeHex(base) ?? '#FFFFFF'
  const a = 0x1a / 255
  const mix = [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * a + parseInt(under.slice(i, i + 2), 16) * (1 - a)))
  return '#' + mix.map((c) => c.toString(16).padStart(2, '0')).join('').toUpperCase()
}

/** Fondo de referencia bajo `--brand-soft` en el panel: neutral-100, un poco más oscuro que el fondo neutral-50 (margen). */
export const PANEL_DARKEST_BG = '#F5F5F5'

/** Oscurece `color` hacia negro (pasos de 5 %) hasta contrastar ≥ `min` con `bg`. */
export function darkenUntil(color: string, bg: string, min: number): string {
  const hex = normalizeHex(color) ?? DEFAULT_BRAND
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  for (let k = 0; k <= 20; k++) {
    const f = 1 - k * 0.05
    const out = '#' + rgb.map((c) => Math.round(c * f).toString(16).padStart(2, '0')).join('').toUpperCase()
    if ((contrastRatio(out, bg) ?? 0) >= min) return out
  }
  return '#000000'
}

/**
 * `--brand-text` del panel: textos de marca de tamaño normal (enlaces, pestaña y navegación activas) que se leen
 * sobre blanco y sobre `--brand-soft` (pintado sobre el gris más oscuro del panel) con 4.5:1. La marca tal cual si alcanza; si no, la marca oscurecida (mismo
 * tono). Marcas que ni siquiera llegan a 3:1 con blanco usan el neutro oscuro, igual que el sitio público.
 */
export function panelBrandText(brandColor: string): string {
  const brand = normalizeHex(brandColor) ?? DEFAULT_BRAND
  if (!brandReadableOnWhite(brand)) return NEUTRAL_TEXT
  return darkenUntil(brand, softOn(brand, PANEL_DARKEST_BG), MIN_TEXT_CONTRAST)
}
