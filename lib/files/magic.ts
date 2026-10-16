/** Verificación de tipo de archivo por bytes mágicos (puro: servidor y pruebas). */

export type SniffableMime = 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf'

/** Extensión por tipo MIME aceptado. */
export const MIME_EXT: Record<SniffableMime, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
}

export const IMAGE_MIMES: readonly SniffableMime[] = ['image/jpeg', 'image/png', 'image/webp']

const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v)

/** Verifica los primeros bytes contra el tipo declarado (evita archivos renombrados). */
export function magicMatches(mime: string, b: Uint8Array): boolean {
  switch (mime) {
    case 'image/jpeg':
      return startsWith(b, [0xff, 0xd8, 0xff])
    case 'image/png':
      return startsWith(b, [0x89, 0x50, 0x4e, 0x47])
    case 'image/webp':
      return startsWith(b, [0x52, 0x49, 0x46, 0x46]) && startsWith(b, [0x57, 0x45, 0x42, 0x50], 8)
    case 'application/pdf':
      return startsWith(b, [0x25, 0x50, 0x44, 0x46])
    default:
      return false
  }
}
