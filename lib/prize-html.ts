import DOMPurify, { type UponSanitizeAttributeHook } from 'isomorphic-dompurify'

const TAGS = ['p', 'br', 'b', 'strong', 'i', 'em', 'u', 's', 'span', 'div', 'small', 'ul', 'ol', 'li', 'h2', 'h3', 'h4']
const COLOR = /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.,%\s]+\)|hsla?\(\s*[\d.,%\sdeg]+\)|[a-z]{3,20})$/i

/** Deja de `style` solo la declaración `color` con un valor simple; si no queda nada se elimina. */
function onlyColor(style: string): string {
  for (const decl of style.split(';')) {
    const i = decl.indexOf(':')
    if (i < 0) continue
    const prop = decl.slice(0, i).trim().toLowerCase()
    const value = decl.slice(i + 1).trim()
    if (prop === 'color' && COLOR.test(value)) return `color: ${value}`
  }
  return ''
}

/** Sanea el HTML del premio: formato básico y `style` solo con `color`. */
export function sanitizePrizeHtml(html: string): string {
  const hook: UponSanitizeAttributeHook = (_node, data) => {
    if (data.attrName !== 'style') return
    const clean = onlyColor(data.attrValue)
    if (clean) data.attrValue = clean
    else data.keepAttr = false
  }
  DOMPurify.addHook('uponSanitizeAttribute', hook)
  try {
    return DOMPurify.sanitize(html, { ALLOWED_TAGS: TAGS, ALLOWED_ATTR: ['style'] }).trim()
  } finally {
    DOMPurify.removeHook('uponSanitizeAttribute', hook)
  }
}
