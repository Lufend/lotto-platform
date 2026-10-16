import { NextRequest, NextResponse } from 'next/server'

type SetAll = (list: { name: string; value: string; options: object }[], headers: Record<string, string>) => void
const getUser = vi.fn()
let setAll: SetAll | null = null
vi.mock('@supabase/ssr', () => ({
  createServerClient: (_u: string, _k: string, opts: { cookies: { setAll: SetAll } }) => {
    setAll = opts.cookies.setAll
    return { auth: { getUser } }
  },
}))

const { refreshSession } = await import('@/lib/supabase/proxy')

beforeEach(() => {
  getUser.mockReset()
  setAll = null
  vi.stubEnv('SUPABASE_URL', 'https://example.supabase.co')
  vi.stubEnv('SUPABASE_ANON_KEY', 'anon')
})
afterEach(() => vi.unstubAllEnvs())

test('sin cookie de sesión: no llama a Supabase', async () => {
  const s = await refreshSession(new NextRequest('http://demo.localhost:3000/admin', { headers: { cookie: 'otra=1' } }))
  expect(s.userId).toBeNull()
  expect(getUser).not.toHaveBeenCalled()
})

test('token renovado: cookie nueva en la request y en la respuesta, con headers anti-caché', async () => {
  const request = new NextRequest('http://demo.localhost:3000/admin', { headers: { cookie: 'sb-abc-auth-token=vieja' } })
  getUser.mockImplementation(async () => {
    setAll!([{ name: 'sb-abc-auth-token', value: 'nueva', options: { path: '/', httpOnly: false } }], {
      'Cache-Control': 'private, no-store',
    })
    return { data: { user: { id: 'u1' } }, error: null }
  })
  const s = await refreshSession(request)
  expect(s.userId).toBe('u1')
  // La app ve la cookie nueva en esta misma petición (los headers se copian después).
  expect(new Headers(request.headers).get('cookie')).toContain('sb-abc-auth-token=nueva')
  const res = s.apply(NextResponse.next())
  expect(res.headers.get('set-cookie')).toContain('sb-abc-auth-token=nueva')
  expect(res.headers.get('cache-control')).toBe('private, no-store')
})

test('sesión inválida: userId null', async () => {
  getUser.mockResolvedValue({ data: { user: null }, error: new Error('invalid') })
  const s = await refreshSession(
    new NextRequest('http://demo.localhost:3000/admin', { headers: { cookie: 'sb-abc-auth-token=x' } }),
  )
  expect(s.userId).toBeNull()
})
