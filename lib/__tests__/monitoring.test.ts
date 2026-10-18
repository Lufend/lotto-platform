import { monitoringEnabled, scrubEvent, scrubUrl } from '@/lib/monitoring'

test('panel y /super no se reportan (teléfono en /admin/participantes/[phone])', () => {
  for (const url of [
    'https://demo.mx/admin/participantes/5512345678',
    'https://demo.mx/admin',
    'https://demo.mx/ADMIN/boletos?q=5512345678',
    'https://panel.mx/super/clientes/1b2c',
    'https://panel.mx/super',
    '/admin/participantes/5512345678',
  ]) {
    expect(scrubUrl(url), url).toBeNull()
  }
  expect(scrubEvent({ type: 'pageview', url: 'https://demo.mx/admin/participantes/5512345678' })).toBeNull()
  expect(scrubEvent({ type: 'vital', url: 'https://demo.mx/admin/participantes/5512345678', route: '/admin/participantes/[phone]' })).toBeNull()
})

test('rutas parecidas a /admin que no lo son se reportan', () => {
  expect(scrubUrl('https://demo.mx/administrador')).toBe('https://demo.mx/administrador')
  expect(scrubUrl('https://demo.mx/superventa')).toBe('https://demo.mx/superventa')
})

test('scrubUrl quita query y hash; series de 7+ dígitos en la ruta → [n]', () => {
  expect(scrubUrl('https://demo.mx/D001-lista?n=000123')).toBe('https://demo.mx/D001-lista')
  expect(scrubUrl('https://demo.mx/pagos#access_token=xyz')).toBe('https://demo.mx/pagos')
  expect(scrubUrl('https://demo.mx/x/5512345678/y')).toBe('https://demo.mx/x/[n]/y')
  expect(scrubUrl('https://demo.mx/D100K-lista')).toBe('https://demo.mx/D100K-lista')
  expect(scrubUrl('/rel?x=1#y')).toBe('/rel')
  expect(scrubEvent({ type: 'pageview', url: 'https://demo.mx/?t=1', extra: 1 })).toEqual({ type: 'pageview', url: 'https://demo.mx/', extra: 1 })
})

test('monitoringEnabled: solo el despliegue de producción de Vercel', () => {
  expect(monitoringEnabled({ VERCEL_ENV: 'production' })).toBe(true)
  expect(monitoringEnabled({ VERCEL_ENV: 'preview', NODE_ENV: 'production', VERCEL: '1' })).toBe(false)
  expect(monitoringEnabled({ VERCEL_ENV: 'development' })).toBe(false)
  expect(monitoringEnabled({ NODE_ENV: 'production', VERCEL: '1' })).toBe(false)
  expect(monitoringEnabled({})).toBe(false)
})
