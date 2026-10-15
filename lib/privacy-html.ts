import DOMPurify from 'isomorphic-dompurify'

/**
 * Sanea el aviso de privacidad del cliente: formato básico y enlaces http(s)/mailto. Lo usan la
 * página pública `/aviso-privacidad` y la vista previa del panel (mismo resultado en ambos).
 */
export function sanitizePrivacyHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ['p', 'br', 'strong', 'em', 'b', 'i', 'u', 'ul', 'ol', 'li', 'h2', 'h3', 'a'],
    ALLOWED_ATTR: ['href'],
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:)/i,
  }).trim()
}

/** Clases del contenedor del aviso (página pública y vista previa del panel). */
export const PRIVACY_PROSE_CLASS =
  'flex flex-col gap-3 text-sm text-neutral-800 [&_a]:text-brand [&_a]:underline [&_h2]:text-lg [&_h2]:font-bold [&_h3]:font-bold [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5'
