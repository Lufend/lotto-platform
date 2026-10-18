import { monitoringEnabled, scrubUrl } from '@/lib/monitoring'

test('scrubUrl quita query y hash (teléfonos, tokens), conserva origen y ruta', () => {
  expect(scrubUrl('https://demo.mx/admin/participantes?q=5512345678')).toBe('https://demo.mx/admin/participantes')
  expect(scrubUrl('https://panel.mx/super/aceptar?token=abc#access_token=xyz')).toBe('https://panel.mx/super/aceptar')
  expect(scrubUrl('https://demo.mx/D001-lista')).toBe('https://demo.mx/D001-lista')
  expect(scrubUrl('/rel?x=1#y')).toBe('/rel')
})

test('monitoringEnabled: solo producción en Vercel', () => {
  expect(monitoringEnabled({ NODE_ENV: 'production', VERCEL: '1' })).toBe(true)
  expect(monitoringEnabled({ NODE_ENV: 'production' })).toBe(false)
  expect(monitoringEnabled({ NODE_ENV: 'development', VERCEL: '1' })).toBe(false)
  expect(monitoringEnabled({ NODE_ENV: 'test', VERCEL: '1' })).toBe(false)
})
