'use server'

import { refresh } from 'next/cache'
import type { z } from 'zod'
import { requireMember } from '@/lib/admin/session'
import { suspendedWriteError } from '@/lib/admin/suspension'
import { createServerSupabase } from '@/lib/supabase/server'
import { MESSAGES, logApiError, rpcFieldError } from '@/lib/api/errors'
import {
  TENANT_RPC_FIELD_MESSAGES,
  brandSchema,
  contentIssues,
  contentSchema,
  issuesByKey,
  tenantPatchSchema,
} from '@/lib/admin/schemas'
import { tenantSettingsWriteSchema } from '@/lib/tenant-settings'
import { ImageUploadError, uploadPublicImage } from '@/lib/admin/images'
import { invalidateTenantPublicData } from '@/lib/admin/cache'
import { cleanPrivacyHtml } from '@/lib/admin/html-save'
import { ASSET_URL_MESSAGE, isPublicAssetUrl } from '@/lib/admin/asset-url'

export type TenantSaveResult = { ok: true } | { ok: false; error: string; fieldErrors?: Record<string, string> }

const INVALID = 'Revisa los campos marcados.'

/**
 * Valida una sección con su esquema y guarda solo sus claves con `admin_update_tenant` (sesión del
 * usuario; el tenant sale del miembro, nunca del cliente). Errores de la RPC con DETAIL → error del
 * campo. Después invalida los datos públicos cacheados y refresca la página.
 */
async function saveSection(
  name: string,
  schema: z.ZodType<Record<string, unknown>>,
  input: unknown,
  toPatch: (data: Record<string, unknown>) => Record<string, unknown> = (d) => d,
  issues: (error: z.ZodError) => Record<string, string> = issuesByKey,
): Promise<TenantSaveResult> {
  const member = await requireMember(['admin', 'superadmin'])
  const parsed = schema.safeParse(input)
  if (!parsed.success) return { ok: false, error: INVALID, fieldErrors: issues(parsed.error) }
  const patch = tenantPatchSchema.safeParse(toPatch(parsed.data))
  if (!patch.success) return { ok: false, error: INVALID, fieldErrors: issuesByKey(patch.error) }
  // Logo: solo del bucket de este cliente (zod ya exigió el bucket del proyecto).
  if (typeof patch.data.logo_url === 'string' && !isPublicAssetUrl(patch.data.logo_url, member.tenantId)) {
    return { ok: false, error: INVALID, fieldErrors: { logo_url: ASSET_URL_MESSAGE } }
  }

  const supabase = await createServerSupabase()
  const { error } = await supabase.rpc('admin_update_tenant', { p_tenant_id: member.tenantId, p_patch: patch.data })
  if (error) {
    const { code, field } = rpcFieldError(error)
    if (code === 'internal') {
      logApiError(`admin_update_tenant:${name}`, error)
      return { ok: false, error: MESSAGES.internal }
    }
    if (code === 'invalid_input' && field) {
      return { ok: false, error: INVALID, fieldErrors: { [field]: (Object.hasOwn(TENANT_RPC_FIELD_MESSAGES, field) && TENANT_RPC_FIELD_MESSAGES[field]) || MESSAGES.invalid_input } }
    }
    return { ok: false, error: MESSAGES[code] }
  }
  invalidateTenantPublicData(member.tenantId)
  refresh()
  return { ok: true }
}

/** Marca: nombre, logo, color y texto oscuro. */
export async function saveBrand(input: unknown): Promise<TenantSaveResult> {
  return saveSection('brand', brandSchema, input, (d) => ({ ...d, name: String(d.name).trim() }))
}

/** Contenido: contacto, redes, aviso de pago, FAQ (lista completa), aviso de privacidad y estados. */
export async function saveContent(input: unknown): Promise<TenantSaveResult> {
  return saveSection('content', contentSchema, input, (d) => ({
    ...d,
    faq: (d.faq as { q: string; a: string }[]).map(({ q, a }) => ({ q: q.trim(), a: a.trim() })),
    // Mismo saneador que la página pública; solo si la sección trae la clave.
    ...('privacy_notice_html' in d ? { privacy_notice_html: cleanPrivacyHtml(d.privacy_notice_html as string | null) } : {}),
  }), contentIssues)
}

/** Opciones: el objeto `settings` completo (esquema estricto). */
export async function saveOptions(input: unknown): Promise<TenantSaveResult> {
  return saveSection('settings', tenantSettingsWriteSchema, input, (d) => ({ settings: d }))
}

export type UploadLogoResult = { ok: true; url: string } | { ok: false; error: string }

/** Sube el logo (`<tenant>/logo/<uuid>.<ext>`) y devuelve su URL pública; se guarda con "Guardar". */
export async function uploadLogo(formData: FormData): Promise<UploadLogoResult> {
  const member = await requireMember(['admin', 'superadmin'])
  const file = formData.get('file')
  if (!(file instanceof File)) return { ok: false, error: MESSAGES.invalid_input }
  const suspended = await suspendedWriteError(member)
  if (suspended) return { ok: false, error: suspended }
  try {
    return { ok: true, url: await uploadPublicImage(member.tenantId, 'logo', file) }
  } catch (err) {
    if (err instanceof ImageUploadError) {
      if (err.code === 'internal') logApiError('admin_upload_logo', err.cause ?? err)
      return { ok: false, error: err.code === 'unsupported_type' ? 'Sube una imagen JPG, PNG o WEBP.' : MESSAGES[err.code] }
    }
    logApiError('admin_upload_logo', err)
    return { ok: false, error: MESSAGES.internal }
  }
}
