/** Roles y membresías del panel (puro, sin dependencias de servidor). */

export type Role = 'superadmin' | 'admin' | 'seller'

export type MemberContext = {
  userId: string
  email: string
  tenantId: string
  role: Role
  sellerId: string | null
}

/** Fila de `members` tal como la lee el usuario con su sesión (RLS: ve sus propias filas). */
export type MemberRow = { tenant_id: string | null; role: string; seller_id: string | null }

export const ROLE_LABEL: Record<Role, string> = {
  superadmin: 'Superadmin',
  admin: 'Administrador',
  seller: 'Vendedor',
}

/**
 * Membresía efectiva del usuario en `tenantId` (misma regla que `auth_role()` en SQL):
 * un superadmin (tenant nulo) vale para cualquier cliente; si no, la fila del cliente.
 * Un vendedor sin `seller_id` no cuenta. Devuelve null sin acceso.
 */
export function pickMembership(
  rows: readonly MemberRow[],
  tenantId: string,
): { role: Role; sellerId: string | null } | null {
  if (rows.some((r) => r.tenant_id === null && r.role === 'superadmin')) return { role: 'superadmin', sellerId: null }
  const row = rows.find((r) => r.tenant_id === tenantId)
  if (!row) return null
  if (row.role === 'admin') return { role: 'admin', sellerId: null }
  if (row.role === 'seller' && row.seller_id) return { role: 'seller', sellerId: row.seller_id }
  return null
}

/** Sin lista de roles, cualquier miembro pasa. */
export function hasRole(role: Role, roles?: readonly Role[]): boolean {
  return !roles || roles.length === 0 || roles.includes(role)
}

export type NavItem = { href: string; label: string; roles?: readonly Role[] }

/** Navegación del panel; `roles` omitido = todos. Rifas, Participantes, Ruleta y Configuración no las ve el vendedor. */
export const NAV_ITEMS: readonly NavItem[] = [
  { href: '/admin', label: 'Inicio' },
  { href: '/admin/rifas', label: 'Rifas', roles: ['superadmin', 'admin'] },
  { href: '/admin/boletos', label: 'Boletos' },
  { href: '/admin/comprobantes', label: 'Comprobantes' },
  { href: '/admin/participantes', label: 'Participantes', roles: ['superadmin', 'admin'] },
  { href: '/admin/ruleta', label: 'Ruleta', roles: ['superadmin', 'admin'] },
  { href: '/admin/configuracion', label: 'Configuración', roles: ['superadmin', 'admin'] },
]

export function navItemsFor(role: Role): NavItem[] {
  return NAV_ITEMS.filter((i) => hasRole(role, i.roles))
}

/** Ítem activo: coincidencia exacta para `/admin`; prefijo de segmento para el resto. */
export function isNavActive(href: string, pathname: string): boolean {
  if (href === '/admin') return pathname === '/admin'
  return pathname === href || pathname.startsWith(href + '/')
}
