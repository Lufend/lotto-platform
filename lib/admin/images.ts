import 'server-only'
import { createServiceClient } from '@/lib/supabase/service'
import { IMAGE_MIMES, MIME_EXT, magicMatches, type SniffableMime } from '@/lib/files/magic'

export const PUBLIC_ASSETS_BUCKET = 'public-assets'
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024

export type ImageKind = 'logo' | 'cover' | 'prize' | 'ticket' | 'winner'
const KINDS: readonly ImageKind[] = ['logo', 'cover', 'prize', 'ticket', 'winner']

export type ImageUploadCode = 'invalid_input' | 'file_too_large' | 'unsupported_type' | 'internal'

/** Falla de `uploadPublicImage` con un código mapeable a `MESSAGES`. */
export class ImageUploadError extends Error {
  constructor(readonly code: ImageUploadCode, cause?: unknown) {
    super(code, { cause })
    this.name = 'ImageUploadError'
  }
}

/**
 * Sube una imagen pública del cliente al bucket `public-assets` en `<tenant>/<kind>/<uuid>.<ext>` y
 * devuelve su URL pública. ≤ 4 MB, JPG/PNG/WEBP verificados por bytes mágicos.
 * Usa service role: llamar SOLO después de `requireMember` (con el rol adecuado) y de `suspendedWriteError`
 * (cliente suspendido), con su `tenantId`.
 */
export async function uploadPublicImage(tenantId: string, kind: ImageKind, file: File): Promise<string> {
  if (!KINDS.includes(kind) || !/^[0-9a-f-]{36}$/i.test(tenantId)) throw new ImageUploadError('invalid_input')
  if (!(file instanceof File) || file.size === 0) throw new ImageUploadError('invalid_input')
  if (file.size > MAX_IMAGE_BYTES) throw new ImageUploadError('file_too_large')
  const mime = file.type as SniffableMime
  if (!IMAGE_MIMES.includes(mime)) throw new ImageUploadError('unsupported_type')

  let bytes: Uint8Array
  try {
    bytes = new Uint8Array(await file.arrayBuffer())
  } catch (err) {
    throw new ImageUploadError('invalid_input', err)
  }
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new ImageUploadError('file_too_large')
  if (!magicMatches(mime, bytes)) throw new ImageUploadError('unsupported_type')

  const path = `${tenantId}/${kind}/${crypto.randomUUID()}.${MIME_EXT[mime]}`
  const bucket = createServiceClient().storage.from(PUBLIC_ASSETS_BUCKET)
  const { error } = await bucket.upload(path, bytes, { contentType: mime, upsert: false, cacheControl: '31536000' })
  if (error) throw new ImageUploadError('internal', error)
  return bucket.getPublicUrl(path).data.publicUrl
}

/**
 * Borra (mejor esfuerzo) una imagen subida con `uploadPublicImage` a partir de su URL pública. Solo si la
 * URL es de `<tenantId>/<kind>/` en el bucket; cualquier otra se ignora. Nunca lanza (se registra).
 */
export async function removePublicImage(tenantId: string, kind: ImageKind, url: string): Promise<void> {
  try {
    const bucket = createServiceClient().storage.from(PUBLIC_ASSETS_BUCKET)
    const base = bucket.getPublicUrl('').data.publicUrl.replace(/\/?$/, '/')
    if (!url.startsWith(base)) return
    const path = decodeURIComponent(url.slice(base.length).split(/[?#]/)[0])
    if (!new RegExp(`^${tenantId}/${kind}/[0-9a-f-]{36}\\.(jpg|png|webp)$`, 'i').test(path)) return
    const { error } = await bucket.remove([path])
    if (error) console.error('[admin/images] no se pudo borrar la imagen', { message: error.message })
  } catch (err) {
    console.error('[admin/images] no se pudo borrar la imagen', { message: (err as Error)?.message })
  }
}
