import 'server-only'
import { createServiceClient } from '@/lib/supabase/service'
import { fail, failRpc, json, resolveTenantId } from '@/lib/api/read-common'
import { normalizePhone } from '@/lib/domain/phone'
import { clientIp } from '@/lib/request'

/** POST /api/contact — body JSON `{ phone }` (el teléfono no viaja en la URL). */
export async function handleContact(req: Request): Promise<Response> {
  const tenantId = await resolveTenantId(req)
  if (tenantId instanceof Response) return tenantId
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return fail('invalid_input')
  }
  const raw = (body as { phone?: unknown } | null)?.phone
  if (typeof raw !== 'string' || raw.length > 40) return fail('invalid_input')
  const phone = normalizePhone(raw)
  if (!phone) return fail('invalid_input')
  const { data, error } = await createServiceClient().rpc('lookup_contact', {
    p_tenant_id: tenantId, p_phone: phone, p_client_ip: clientIp(req),
  })
  if (error) return failRpc('contact', error)
  return json(data)
}
