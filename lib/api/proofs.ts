import 'server-only'
import { logApiError } from '@/lib/api/errors'
import { fail, failRpc, json, resolveRaffle } from '@/lib/api/read-common'
import { normalizePhone } from '@/lib/domain/phone'
import { tenantIdFrom } from '@/lib/request'
import { createServiceClient } from '@/lib/supabase/service'

// Límite de cuerpo de Vercel (~4.5 MB): comprobantes de hasta 4 MB.
export const MAX_PROOF_BYTES = 4 * 1024 * 1024
const MAX_BYTES = MAX_PROOF_BYTES
const MULTIPART_OVERHEAD = 1024 * 1024
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
}

const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v)

/** Verifica los primeros bytes contra el tipo declarado (evita archivos renombrados). */
function magicMatches(mime: string, b: Uint8Array): boolean {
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

/** POST /api/proofs — multipart {raffleId, phone, file}: sube el comprobante y llama `attach_proof`. */
export async function handleProof(req: Request): Promise<Response> {
  const headerTenant = tenantIdFrom(req)
  if (!headerTenant || !UUID.test(headerTenant)) return fail('not_found')

  const declared = Number(req.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > MAX_BYTES + MULTIPART_OVERHEAD) return fail('file_too_large')

  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return fail('invalid_input')
  }
  const raffleId = form.get('raffleId')
  const rawPhone = form.get('phone')
  const file = form.get('file')
  if (typeof raffleId !== 'string' || typeof rawPhone !== 'string') return fail('invalid_input')

  let resolved: Awaited<ReturnType<typeof resolveRaffle>>
  try {
    resolved = await resolveRaffle(req, raffleId)
  } catch (err) {
    logApiError('proofs', err)
    return fail('internal')
  }
  if (resolved instanceof Response) return resolved
  const { tenantId, raffle } = resolved

  const phone = normalizePhone(rawPhone.slice(0, 40))
  if (!phone) return fail('invalid_input')
  if (typeof file === 'string' || file === null) return fail('invalid_input')

  if (file.size > MAX_BYTES) return fail('file_too_large')
  const ext = EXT[file.type]
  if (!ext) return fail('unsupported_type')

  let bytes: Uint8Array
  try {
    bytes = new Uint8Array(await file.arrayBuffer())
  } catch {
    return fail('invalid_input')
  }
  if (!magicMatches(file.type, bytes)) return fail('unsupported_type')

  const path = `${tenantId}/${raffle.id}/${phone}/${crypto.randomUUID()}.${ext}`
  const db = createServiceClient()
  const bucket = db.storage.from('proofs')
  const { error: upErr } = await bucket.upload(path, bytes, { contentType: file.type, upsert: false })
  if (upErr) {
    logApiError('proofs', upErr)
    return fail('internal')
  }

  const { data, error } = await db.rpc('attach_proof', {
    p_tenant_id: tenantId,
    p_raffle_id: raffle.id,
    p_phone: phone,
    p_storage_path: path,
  })
  if (error || !data) {
    // Mejor esfuerzo: no dejar el objeto huérfano.
    await bucket.remove([path]).catch(() => {})
    if (error) return failRpc('proofs', error)
    logApiError('proofs', { message: 'attach_proof sin id' })
    return fail('internal')
  }
  return json({ proofId: data as string })
}
