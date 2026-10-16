import { normalizeHost, normalizeDomainInput, hostToLookup, requestHost } from '@/lib/tenant'

const none = () => new URLSearchParams()

test('normalizeHost quita www, puerto y mayúsculas', () => {
  expect(normalizeHost('WWW.RifasX.com:443')).toBe('rifasx.com')
  expect(normalizeHost('demo.localhost:3000')).toBe('demo.localhost')
  expect(normalizeHost('  rifas.mx.  ')).toBe('rifas.mx')
})

test('hostToLookup: <slug>.localhost → slug', () => {
  expect(hostToLookup('demo.localhost:3000', none(), 'panel.app')).toEqual({ kind: 'slug', slug: 'demo' })
})

test('hostToLookup: localhost con ?tenant= → slug', () => {
  expect(hostToLookup('localhost:3000', new URLSearchParams('tenant=demo'), 'panel.app')).toEqual({ kind: 'slug', slug: 'demo' })
  expect(hostToLookup('127.0.0.1:3000', new URLSearchParams('tenant=Demo'), 'panel.app')).toEqual({ kind: 'slug', slug: 'demo' })
})

test('hostToLookup: dominio de plataforma → platform', () => {
  expect(hostToLookup('panel.app', none(), 'panel.app')).toEqual({ kind: 'platform' })
  expect(hostToLookup('WWW.Panel.app:443', none(), 'panel.app')).toEqual({ kind: 'platform' })
  // en desarrollo la plataforma puede vivir en *.localhost: gana sobre la regla de slug
  expect(hostToLookup('panel.localhost:3000', none(), 'panel.localhost')).toEqual({ kind: 'platform' })
})

test('hostToLookup: dominio propio → domain normalizado', () => {
  expect(hostToLookup('www.rifasx.com', none(), 'panel.app')).toEqual({ kind: 'domain', domain: 'rifasx.com' })
  // ?tenant= solo aplica a localhost; en dominios reales se ignora
  expect(hostToLookup('rifasx.com', new URLSearchParams('tenant=demo'), 'panel.app')).toEqual({ kind: 'domain', domain: 'rifasx.com' })
  // localhost sin ?tenant= no tiene cliente: se busca como dominio (no existirá)
  expect(hostToLookup('localhost:3000', none(), 'panel.app')).toEqual({ kind: 'domain', domain: 'localhost' })
})

describe('hosts de desarrollo solo fuera de producción', () => {
  afterEach(() => vi.unstubAllEnvs())

  test('en producción sin flag, *.localhost y ?tenant= caen a búsqueda por dominio', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('ALLOW_DEV_TENANT_HOSTS', '')
    expect(hostToLookup('demo.localhost', none(), 'panel.app')).toEqual({ kind: 'domain', domain: 'demo.localhost' })
    expect(hostToLookup('localhost:3000', new URLSearchParams('tenant=demo'), 'panel.app')).toEqual({ kind: 'domain', domain: 'localhost' })
  })

  test('en producción con ALLOW_DEV_TENANT_HOSTS=true siguen activos', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('ALLOW_DEV_TENANT_HOSTS', 'true')
    expect(hostToLookup('demo.localhost', none(), 'panel.app')).toEqual({ kind: 'slug', slug: 'demo' })
  })
})

describe('requestHost', () => {
  test('host normal: se ignora X-Forwarded-Host', () => {
    expect(requestHost('demo.localhost:3000', 'otro.com')).toBe('demo.localhost:3000')
    expect(requestHost('rifas.com', 'otro.com')).toBe('rifas.com')
  })
  test('loopback (petición interna de redirect de Server Action): usa X-Forwarded-Host', () => {
    expect(requestHost('localhost:3000', 'demo.localhost:3000')).toBe('demo.localhost:3000')
    expect(requestHost('127.0.0.1:3000', 'a.com, b.com')).toBe('a.com')
    expect(requestHost('[::1]:3000', 'demo.localhost:3000')).toBe('demo.localhost:3000')
  })
  test('loopback sin X-Forwarded-Host: se queda igual', () => {
    expect(requestHost('localhost:3000', null)).toBe('localhost:3000')
    expect(requestHost('localhost:3000', ' ')).toBe('localhost:3000')
  })
})

test('normalizeDomainInput: quita esquema, ruta, puerto, www y punto final; rechaza lo inválido', () => {
  expect(normalizeDomainInput('  HTTPS://www.RifasX.com:8443/admin?x=1#a ')).toBe('rifasx.com')
  expect(normalizeDomainInput('rifas.mx.')).toBe('rifas.mx')
  expect(normalizeDomainInput('e2e-abc.localhost')).toBe('e2e-abc.localhost')
  expect(normalizeDomainInput('xn--rifas-ola.mx')).toBe('xn--rifas-ola.mx')
  // Saltos de línea tras la ruta/consulta se descartan como en SQL (`.` de ARE cruza líneas).
  expect(normalizeDomainInput('rifas.mx/a\nb')).toBe('rifas.mx')
  expect(normalizeDomainInput('rifas.mx?x=1\r\ny')).toBe('rifas.mx')
  expect(normalizeDomainInput('ri\nfas.mx')).toBeNull()
  for (const bad of ['', '   ', 'localhost', 'rifas', 'ri fas.mx', 'user@rifas.mx', '-rifas.mx', 'rifas-.mx', 'rifás.mx',
    'rifas..mx', 'Ka.mx', 'a'.repeat(64) + '.mx', ('a'.repeat(60) + '.').repeat(5) + 'mx']) {
    expect(normalizeDomainInput(bad), bad).toBeNull()
  }
})
