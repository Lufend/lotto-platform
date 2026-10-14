const TENANT_HEADER = 'x-tenant-id'

/** Id del cliente inyectado por el proxy (header `x-tenant-id`), o null. */
export function tenantIdFrom(req: Request): string | null {
  return req.headers.get(TENANT_HEADER)?.trim() || null
}

/** IP del cliente: primer valor de `x-forwarded-for`, si no `x-real-ip`, si no null. */
export function clientIp(req: Request): string | null {
  const fwd = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  if (fwd) return fwd
  return req.headers.get('x-real-ip')?.trim() || null
}
