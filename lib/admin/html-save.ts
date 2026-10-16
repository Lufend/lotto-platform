import { sanitizePrizeHtml } from '@/lib/prize-html'
import { sanitizePrivacyHtml } from '@/lib/privacy-html'

/*
 * HTML guardado desde el panel: se sanea al guardar con los mismos saneadores que usa el render
 * público (defensa en profundidad: la BD nunca guarda HTML que el sitio no mostraría). Vacío → null.
 */

const clean = (html: string | null | undefined, fn: (s: string) => string): string | null => {
  if (typeof html !== 'string' || !html.trim()) return null
  const out = fn(html)
  return out ? out : null
}

/** HTML del premio de una rifa (mismo saneador que `PrizeHtml`). */
export const cleanPrizeHtml = (html: string | null | undefined) => clean(html, sanitizePrizeHtml)

/** Aviso de privacidad del cliente (mismo saneador que `/aviso-privacidad`). */
export const cleanPrivacyHtml = (html: string | null | undefined) => clean(html, sanitizePrivacyHtml)
