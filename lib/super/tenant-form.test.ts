import { createTenantSchema, parseTenantListParams, suggestedDnsRecord, tenantAcceptUrl, tenantListQuery } from '@/lib/super/tenant-form'

const base = { slug: 'mi-cliente', name: 'Mi Cliente', domain: 'rifas.cliente.mx', brand_color: '', admin_email: 'Admin@Cliente.MX' }

test('alta válida: normaliza slug, dominio, color y correo', () => {
  const r = createTenantSchema.safeParse({ ...base, slug: ' Mi-Cliente ', domain: 'https://WWW.Rifas.Cliente.mx/admin', brand_color: '#cb3c35' })
  expect(r.success).toBe(true)
  expect(r.data).toEqual({ slug: 'mi-cliente', name: 'Mi Cliente', domain: 'rifas.cliente.mx', brand_color: '#CB3C35', admin_email: 'admin@cliente.mx' })
})

test.each([
  ['slug', { slug: 'ab' }],
  ['slug', { slug: 'con espacio' }],
  ['slug', { slug: 'a'.repeat(41) }],
  ['name', { name: '  ' }],
  ['name', { name: 'x'.repeat(101) }],
  ['domain', { domain: 'sin-punto' }],
  ['domain', { domain: 'ñandú.mx' }],
  ['domain', { domain: '' }],
  ['brand_color', { brand_color: 'rojo' }],
  ['admin_email', { admin_email: 'no-es-correo' }],
])('rechaza %s', (field, patch) => {
  const r = createTenantSchema.safeParse({ ...base, ...patch })
  expect(r.success).toBe(false)
  expect(r.error!.issues.map((i) => i.path[0])).toContain(field)
})

test('tenantAcceptUrl: https en producción; http + puerto de la request en *.localhost', () => {
  expect(tenantAcceptUrl('rifas.cliente.mx', 'plataforma.mx')).toBe('https://rifas.cliente.mx/admin/aceptar')
  expect(tenantAcceptUrl('rifas.cliente.mx', 'panel.localhost:3000')).toBe('https://rifas.cliente.mx/admin/aceptar')
  expect(tenantAcceptUrl('e2e-ab12.localhost', 'panel.localhost:3000')).toBe('http://e2e-ab12.localhost:3000/admin/aceptar')
  expect(tenantAcceptUrl('e2e-ab12.localhost', 'panel.localhost')).toBe('http://e2e-ab12.localhost/admin/aceptar')
})

test('suggestedDnsRecord', () => {
  expect(suggestedDnsRecord('cliente.mx', 'cliente.mx')).toEqual({ type: 'A', name: '@', value: '76.76.21.21' })
  expect(suggestedDnsRecord('rifas.cliente.com.mx', 'cliente.com.mx')).toEqual({ type: 'CNAME', name: 'rifas', value: 'cname.vercel-dns.com' })
  expect(suggestedDnsRecord('rifas.cliente.mx')).toBeNull()
  expect(suggestedDnsRecord('rifas.cliente.mx', 'otro.mx')).toBeNull()
})

test('parámetros de la lista', () => {
  expect(parseTenantListParams({ q: ' demo ', estado: 'suspended', page: '2' })).toEqual({ q: 'demo', status: 'suspended', page: 2 })
  expect(parseTenantListParams({ estado: 'x', page: '-1' })).toEqual({ q: '', status: '', page: 1 })
  expect(tenantListQuery('a b', 'active', 3)).toBe('?q=a+b&estado=active&page=3')
  expect(tenantListQuery('', '')).toBe('')
})
