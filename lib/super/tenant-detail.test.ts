import { expect, test } from 'vitest'
import { CACHE_NOTE, REMOVE_DOMAIN_ERRORS, memberEmailSchema, tenantSiteUrl } from './tenant-detail'
import { domainInputSchema } from './tenant-form'

test('domainInputSchema: normaliza como normalizeDomainInput; inválido → error en español', () => {
  expect(domainInputSchema.parse('HTTPS://WWW.Rifas.Cliente.MX:443/admin?x=1')).toBe('rifas.cliente.mx')
  const bad = domainInputSchema.safeParse('no es dominio')
  expect(bad.success).toBe(false)
  expect(bad.error?.issues[0]?.message).toBe('Dominio no válido (p. ej. rifas.cliente.mx).')
})

test('memberEmailSchema: recorta y pasa a minúsculas', () => {
  expect(memberEmailSchema.parse('  Ana@Cliente.MX ')).toBe('ana@cliente.mx')
  expect(memberEmailSchema.safeParse('ana@').success).toBe(false)
})

test('tenantSiteUrl: https en producción; http + puerto de la request en *.localhost', () => {
  expect(tenantSiteUrl('rifas.cliente.mx', 'panel.example.com')).toBe('https://rifas.cliente.mx/')
  expect(tenantSiteUrl('e2e-x.localhost', 'panel.localhost:3000')).toBe('http://e2e-x.localhost:3000/')
  expect(tenantSiteUrl('e2e-x.localhost', 'panel.localhost')).toBe('http://e2e-x.localhost/')
})

test('textos: aviso de caché y errores de super_remove_domain', () => {
  expect(CACHE_NOTE).toBe('el sitio puede tardar hasta 60 s en reflejarlo')
  expect(REMOVE_DOMAIN_ERRORS.primary).toMatch(/principal/)
  expect(REMOVE_DOMAIN_ERRORS.domain).toMatch(/único/)
})
