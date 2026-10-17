import { z } from 'zod'

/**
 * URLs de imágenes que el panel acepta (logo, portadas, premio, boleto, ganador): solo URLs públicas del
 * bucket `public-assets` del propio proyecto de Supabase, `<NEXT_PUBLIC_SUPABASE_URL>/storage/v1/object/public/
 * public-assets/<tenant_id>/<ruta>` (la forma que devuelve `uploadPublicImage`). Cliente y servidor.
 * En SQL (`panel_asset_url_ok`, 0027) se valida la misma ruta con el tenant de la fila; el host solo aquí.
 */

const PUBLIC_ASSETS_PATH = '/storage/v1/object/public/public-assets/'
// Tenant en minúsculas (como `uuid::text` en SQL y en las rutas que genera `uploadPublicImage`).
const REST_RE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/[A-Za-z0-9_-]+(\/[A-Za-z0-9_.-]+)*$/
export const ASSET_URL_MESSAGE = 'Sube la imagen desde el panel (solo se aceptan imágenes del sitio).'

function assetsBase(): string | null {
  // Referencia literal: Next la incrusta en el bundle del cliente.
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').trim().replace(/\/+$/, '')
  return /^https:\/\/\S+$/.test(url) ? url + PUBLIC_ASSETS_PATH : null
}

/** `true` si `url` es una imagen del bucket propio (y del cliente `tenantId`, si se indica). */
export function isPublicAssetUrl(url: string, tenantId?: string): boolean {
  const base = assetsBase()
  if (!base || typeof url !== 'string' || url.length > 1000 || !url.startsWith(base)) return false
  const rest = url.slice(base.length)
  const m = REST_RE.exec(rest)
  if (!m || /(^|\/)\.\.?(\/|$)/.test(rest)) return false
  return tenantId === undefined || m[1] === tenantId.toLowerCase()
}

/** Esquema zod de una URL de imagen del bucket propio (el tenant lo comprueba la Server Action con `isPublicAssetUrl(url, tenantId)`). */
export const publicAssetUrl = z.string().refine((u) => isPublicAssetUrl(u), ASSET_URL_MESSAGE)

/**
 * Como `publicAssetUrl`, pero acepta tal cual los valores de `kept` (los ya guardados): solo se valida una
 * imagen que CAMBIA. Así una URL antigua o de otro proyecto no impide volver a guardar el formulario
 * (misma regla en SQL: `panel_j_asset_url_kept`, 0031).
 */
export function keptOrPublicAssetUrl(kept: readonly (string | null)[]) {
  return z.string().refine((u) => kept.includes(u) || isPublicAssetUrl(u), ASSET_URL_MESSAGE)
}

/** `true` si alguna imagen nueva (no está en `kept`) no es del bucket del cliente `tenantId`. */
export function hasForeignNewImage(values: readonly (string | null)[], kept: readonly (string | null)[], tenantId: string): boolean {
  return values.some((u) => u !== null && !kept.includes(u) && !isPublicAssetUrl(u, tenantId))
}
