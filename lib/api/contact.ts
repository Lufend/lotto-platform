import 'server-only'
import { createServiceClient } from '@/lib/supabase/service'
import { rpcErrorCode } from '@/lib/api/errors'
import { fail, json, resolveTenantId } from '@/lib/api/read-common'
import { normalizePhone } from '@/lib/domain/phone'
import { clientIp } from '@/lib/request'

export async function handleContact(req: Request): Promise<Response> {
  const tenantId = await resolveTenantId(req)
  if (tenantId instanceof Response) return tenantId
  const phone = normalizePhone(new URL(req.url).searchParams.get('phone') ?? '')
  if (!phone) return fail('invalid_input')
  const { data, error } = await createServiceClient().rpc('lookup_contact', {
    p_tenant_id: tenantId, p_phone: phone, p_client_ip: clientIp(req),
  })
  if (error) return fail(rpcErrorCode(error))
  return json(data)
}
