const TENANT_HEADER = 'x-tenant-id'

/** Id del cliente inyectado por el proxy (header `x-tenant-id`), o null. */
export function tenantIdFrom(req: Request): string | null {
  return req.headers.get(TENANT_HEADER)?.trim() || null
}

/** IP del cliente: primer valor de `x-forwarded-for`, si no `x-real-ip`, si no null. */
export function clientIp(req: Request): string | null {
  return clientIpFromHeaders(req.headers)
}

/** `clientIp` a partir de los headers (Server Actions: `await headers()`). */
export function clientIpFromHeaders(h: Pick<Headers, 'get'>): string | null {
  const fwd = h.get('x-forwarded-for')?.split(',')[0]?.trim()
  if (fwd) return fwd
  return h.get('x-real-ip')?.trim() || null
}
