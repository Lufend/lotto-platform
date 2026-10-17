import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { IMAGE_COMPRESSION_WORKER, contentSecurityPolicy, securityHeaders, supabaseOrigins } from '@/lib/security-headers'

const SB = 'https://abcdefghijklmnopqrst.supabase.co'

describe('cabeceras de seguridad', () => {
  test('orígenes de Supabase: https + wss; sin URL → comodín', () => {
    expect(supabaseOrigins(SB)).toEqual({ https: SB, wss: 'wss://abcdefghijklmnopqrst.supabase.co' })
    expect(supabaseOrigins(undefined)).toEqual({ https: 'https://*.supabase.co', wss: 'wss://*.supabase.co' })
    expect(supabaseOrigins('no es url').https).toBe('https://*.supabase.co')
  })

  test('CSP de producción', () => {
    const csp = contentSecurityPolicy({ supabaseUrl: SB, dev: false })
    const d = Object.fromEntries(csp.split('; ').map((x) => [x.split(' ')[0], x.split(' ').slice(1)]))
    expect(d['default-src']).toEqual(["'self'"])
    expect(d['script-src']).not.toContain("'unsafe-eval'")
    expect(d['connect-src']).toEqual(expect.arrayContaining(["'self'", SB, 'wss://abcdefghijklmnopqrst.supabase.co']))
    expect(d['img-src']).toEqual(expect.arrayContaining(["'self'", 'data:', 'blob:', SB]))
    expect(d['frame-ancestors']).toEqual(["'none'"])
    expect(d['object-src']).toEqual(["'none'"])
    expect(d['form-action']).toEqual(["'self'"])
    expect(d['upgrade-insecure-requests']).toEqual([])
  })

  test('CSP de desarrollo: unsafe-eval y sin upgrade-insecure-requests', () => {
    const csp = contentSecurityPolicy({ supabaseUrl: SB, dev: true })
    expect(csp).toContain("'unsafe-eval'")
    expect(csp).not.toContain('upgrade-insecure-requests')
  })

  test('juego completo', () => {
    const h = Object.fromEntries(securityHeaders({ supabaseUrl: SB, dev: false }).map((x) => [x.key, x.value]))
    expect(h['X-Frame-Options']).toBe('DENY')
    expect(h['Referrer-Policy']).toBe('strict-origin-when-cross-origin')
    expect(h['Permissions-Policy']).toContain('camera=()')
    expect(h['X-Content-Type-Options']).toBe('nosniff')
    expect(h['Content-Security-Policy']).toBeTruthy()
  })
})

test('el worker permitido coincide con la versión instalada de browser-image-compression', () => {
  const { version } = JSON.parse(readFileSync('node_modules/browser-image-compression/package.json', 'utf8')) as { version: string }
  expect(IMAGE_COMPRESSION_WORKER).toBe(`https://cdn.jsdelivr.net/npm/browser-image-compression@${version}/dist/browser-image-compression.js`)
  const lib = readFileSync('node_modules/browser-image-compression/dist/browser-image-compression.mjs', 'utf8')
  expect(lib).toContain(IMAGE_COMPRESSION_WORKER)
})
