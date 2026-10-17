import { expect, test } from 'vitest'
import { CACHE_NOTE, REMOVE_DOMAIN_ERRORS, addDomainOutcome, memberEmailSchema, tenantSiteUrl } from './tenant-detail'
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

test('addDomainOutcome: error de Vercel → aviso (no éxito) que dice que el dominio sí quedó agregado', () => {
  const out = addDomainOutcome('rifas.cliente.mx', { status: 'error', message: 'El dominio ya está en uso en otro proyecto de Vercel.' })
  expect(out).not.toHaveProperty('message')
  expect(out).toEqual({
    warning:
      'Dominio rifas.cliente.mx agregado, pero Vercel respondió con error: El dominio ya está en uso en otro proyecto de Vercel. Reintenta la verificación.',
  })
  expect(addDomainOutcome('a.mx', { status: 'error' })).toHaveProperty('warning')
})

test('addDomainOutcome: agregado / ya existía / sin Vercel → mensaje de éxito con la nota de caché', () => {
  for (const status of ['added', 'exists'] as const) {
    const out = addDomainOutcome('rifas.cliente.mx', { status })
    expect(out).toEqual({ message: expect.stringContaining('Dominio rifas.cliente.mx agregado. Agregado en Vercel.') })
    expect((out as { message: string }).message).toContain('60 s')
  }
  expect(addDomainOutcome('a.mx', { status: 'skipped' })).toEqual({ message: expect.stringContaining('Vercel no está configurado') })
})

test('addDomainOutcome: con variante www. agregada lo dice; si www. falla → aviso', () => {
  const ok = addDomainOutcome('cliente.mx', { status: 'added' }, { domain: 'www.cliente.mx', status: 'added' })
  expect(ok).toEqual({ message: expect.stringContaining('Agregado en Vercel, también www.cliente.mx (redirige a cliente.mx).') })
  const bad = addDomainOutcome('cliente.mx', { status: 'added' }, { domain: 'www.cliente.mx', status: 'error', message: 'Falló.' })
  expect(bad).toEqual({
    warning: 'Dominio cliente.mx agregado en Vercel, pero www.cliente.mx no: Falló. Agrégalo a mano en Vercel (redirigir a cliente.mx).',
  })
})
