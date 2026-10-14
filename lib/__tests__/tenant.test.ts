import { normalizeHost, hostToLookup } from '@/lib/tenant'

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
