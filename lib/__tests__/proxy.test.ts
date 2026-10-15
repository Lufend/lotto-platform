import { NextRequest } from 'next/server'
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server'

const resolveTenant = vi.fn()
vi.mock('@/lib/tenant-resolver', () => ({ resolveTenant: (...a: unknown[]) => resolveTenant(...a) }))

const { proxy, config } = await import('@/proxy')

const SPOOF = '11111111-1111-1111-1111-111111111111'
const REAL = '22222222-2222-2222-2222-222222222222'

function req(url: string) {
  return new NextRequest(url, { headers: { 'x-tenant-id': SPOOF } })
}
/**
 * Valor del header de request que la app recibirá tras NextResponse.next/rewrite.
 * `x-middleware-override-headers` lista los headers que sobreviven: si falta el nombre,
 * el header se eliminó (null). Si no hay override, el header original pasaría intacto.
 */
function forwarded(res: Response, name: string) {
  const list = res.headers.get('x-middleware-override-headers')
  if (list === null) return 'NOT-OVERRIDDEN'
  return list.split(',').includes(name) ? res.headers.get(`x-middleware-request-${name}`) : null
}

beforeEach(() => resolveTenant.mockReset())

test('cliente activo: x-tenant-id falsificado se reemplaza por el resuelto', async () => {
  resolveTenant.mockResolvedValue({ id: REAL, status: 'active' })
  const res = await proxy(req('http://demo.localhost:3000/'))
  expect(forwarded(res, 'x-tenant-id')).toBe(REAL)
})

test('host desconocido: rewrite y x-tenant-id falsificado eliminado', async () => {
  resolveTenant.mockResolvedValue(null)
  const res = await proxy(req('http://nadie.localhost:3000/foto.png'))
  expect(res.headers.get('x-middleware-rewrite')).toContain('/not-configured')
  expect(forwarded(res, 'x-tenant-id')).toBeNull()
})

test('suspendido: rewrite con m=suspended y sin x-tenant-id', async () => {
  resolveTenant.mockResolvedValue({ id: REAL, status: 'suspended' })
  const res = await proxy(req('http://demo.localhost:3000/'))
  expect(res.headers.get('x-middleware-rewrite')).toContain('/not-configured?m=suspended')
  expect(forwarded(res, 'x-tenant-id')).toBeNull()
})

test('el matcher cubre todo salvo estáticos de Next y favicon', () => {
  const m = (url: string) => unstable_doesMiddlewareMatch({ config, url })
  expect(m('/')).toBe(true)
  expect(m('/S245-lista')).toBe(true)
  expect(m('/boleto.v2')).toBe(true)
  expect(m('/api/proofs.json')).toBe(true)
  expect(m('/_next/static/chunks/a.js')).toBe(false)
  expect(m('/_next/image')).toBe(false)
  expect(m('/favicon.ico')).toBe(false)
  expect(m('/_next/static/x.js')).toBe(false)
  expect(m('/apple-touch-icon.png')).toBe(true)
  expect(m('/logo.png')).toBe(true)
  expect(m('/file.svg')).toBe(true)
  expect(m('/fonts/poppins.woff2')).toBe(true)
  expect(m('/favicon.ico.php')).toBe(true)
})
