import { isAdminPath, isOpenAdminPath, loginUrl, safeNext } from '@/lib/admin/paths'
import { hasRole, isNavActive, navItemsFor, pickMembership, type MemberRow } from '@/lib/admin/member'

describe('safeNext', () => {
  test.each([
    ['/admin', '/admin'],
    ['/admin/rifas', '/admin/rifas'],
    ['/admin/boletos?q=12&r=D001', '/admin/boletos?q=12&r=D001'],
    ['/admin?tab=1', '/admin?tab=1'],
  ])('acepta %s', (input, out) => expect(safeNext(input)).toBe(out))

  test.each([
    null,
    undefined,
    '',
    '/',
    '/administrador',
    '/D001-lista',
    '//evil.com/admin',
    '///evil.com',
    'https://evil.com/admin',
    'javascript:alert(1)',
    '/admin\\..\\evil',
    '\\\\evil.com/admin',
    '/admin/../D001-lista',
    '/admin/%2e%2e/x',
    '/admin//evil.com',
    '/admin/login',
    '/admin/login?next=/admin',
    '/admin/aceptar',
    '/admin/x\n',
    'admin',
    '/admin/' + 'a'.repeat(3000),
  ])('rechaza %j', (input) => expect(safeNext(input)).toBeNull())
})

test('loginUrl solo conserva destinos seguros y omite la portada', () => {
  expect(loginUrl('/admin/rifas?x=1')).toBe('/admin/login?next=%2Fadmin%2Frifas%3Fx%3D1')
  expect(loginUrl('/admin')).toBe('/admin/login')
  expect(loginUrl('//evil.com')).toBe('/admin/login')
  expect(loginUrl(null)).toBe('/admin/login')
})

test('isAdminPath / isOpenAdminPath', () => {
  expect(isAdminPath('/admin')).toBe(true)
  expect(isAdminPath('/admin/rifas')).toBe(true)
  expect(isAdminPath('/administrador')).toBe(false)
  expect(isAdminPath('/')).toBe(false)
  expect(isOpenAdminPath('/admin/login')).toBe(true)
  expect(isOpenAdminPath('/admin/aceptar')).toBe(true)
  expect(isOpenAdminPath('/admin/aceptar/confirmar')).toBe(true)
  expect(isOpenAdminPath('/admin/recuperar')).toBe(true)
  expect(isOpenAdminPath('/admin/recuperarx')).toBe(false)
  expect(isOpenAdminPath('/admin/loginx')).toBe(false)
  expect(isOpenAdminPath('/admin')).toBe(false)
})

describe('pickMembership', () => {
  const T = 'tenant-a'
  const row = (r: Partial<MemberRow>): MemberRow => ({ tenant_id: T, role: 'admin', seller_id: null, ...r })

  test('sin filas → null', () => expect(pickMembership([], T)).toBeNull())
  test('admin del cliente', () => expect(pickMembership([row({})], T)).toEqual({ role: 'admin', sellerId: null }))
  test('vendedor con seller_id', () =>
    expect(pickMembership([row({ role: 'seller', seller_id: 's1' })], T)).toEqual({ role: 'seller', sellerId: 's1' }))
  test('vendedor sin seller_id → null', () => expect(pickMembership([row({ role: 'seller' })], T)).toBeNull())
  test('miembro de otro cliente → null', () => expect(pickMembership([row({ tenant_id: 'otro' })], T)).toBeNull())
  test('superadmin (tenant nulo) vale para cualquier cliente y gana', () => {
    expect(pickMembership([row({ tenant_id: null, role: 'superadmin' })], T)).toEqual({ role: 'superadmin', sellerId: null })
    expect(
      pickMembership([row({ role: 'seller', seller_id: 's1' }), row({ tenant_id: null, role: 'superadmin' })], T),
    ).toEqual({ role: 'superadmin', sellerId: null })
  })
  test('rol desconocido → null', () => expect(pickMembership([row({ role: 'owner' })], T)).toBeNull())
})

test('hasRole', () => {
  expect(hasRole('seller')).toBe(true)
  expect(hasRole('seller', [])).toBe(true)
  expect(hasRole('seller', ['admin', 'superadmin'])).toBe(false)
  expect(hasRole('superadmin', ['admin', 'superadmin'])).toBe(true)
})

test('navegación por rol', () => {
  const labels = (r: Parameters<typeof navItemsFor>[0]) => navItemsFor(r).map((i) => i.label)
  expect(labels('admin')).toEqual(['Inicio', 'Rifas', 'Boletos', 'Comprobantes', 'Participantes', 'Ruleta', 'Configuración'])
  expect(labels('superadmin')).toEqual(labels('admin'))
  expect(labels('seller')).toEqual(['Inicio', 'Boletos', 'Comprobantes'])
})

test('isNavActive', () => {
  expect(isNavActive('/admin', '/admin')).toBe(true)
  expect(isNavActive('/admin', '/admin/rifas')).toBe(false)
  expect(isNavActive('/admin/rifas', '/admin/rifas/123')).toBe(true)
  expect(isNavActive('/admin/rifas', '/admin/rifasx')).toBe(false)
})
