import { serverEnv } from '@/lib/env'
test('lista las variables faltantes', () => {
  const saved = { ...process.env }
  delete process.env.SUPABASE_SERVICE_ROLE_KEY
  delete process.env.PLATFORM_DOMAIN
  expect(() => serverEnv()).toThrow(/SUPABASE_SERVICE_ROLE_KEY.*PLATFORM_DOMAIN|PLATFORM_DOMAIN.*SUPABASE_SERVICE_ROLE_KEY/)
  process.env = saved
})
test('devuelve valores cuando existen', () => {
  Object.assign(process.env, { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 's', PLATFORM_DOMAIN: 'panel.test' })
  expect(serverEnv().PLATFORM_DOMAIN).toBe('panel.test')
})
