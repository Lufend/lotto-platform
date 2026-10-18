import { NextRequest } from 'next/server'
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server'

const resolveTenant = vi.fn()
const clearTenantResolverCache = vi.fn()
const getTenantSite = vi.fn()
vi.mock('@/lib/tenant-resolver', () => ({
  resolveTenant: (...a: unknown[]) => resolveTenant(...a),
  clearTenantResolverCache: () => clearTenantResolverCache(),
  getTenantSite: (...a: unknown[]) => getTenantSite(...a),
  SITE_REFRESH_MIN_MS: 5_000,
}))
const refreshSession = vi.fn()
vi.mock('@/lib/supabase/proxy', () => ({ refreshSession: (...a: unknown[]) => refreshSession(...a) }))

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

const site = (codes: string[], flags: { roulettePublic?: boolean; sourceAliasesEnabled?: boolean } = {}) => ({
  codes: new Set(codes.map((c) => c.toLowerCase())),
  roulettePublic: flags.roulettePublic ?? false,
  sourceAliasesEnabled: flags.sourceAliasesEnabled ?? false,
})

beforeEach(() => {
  getTenantSite.mockReset()
  getTenantSite.mockResolvedValue(site(['D001']))
  clearTenantResolverCache.mockReset()
  resolveTenant.mockReset()
  refreshSession.mockReset()
})

/** Sesión simulada: `apply` agrega una cookie renovada a la respuesta. */
function session(userId: string | null) {
  const apply = vi.fn((res: Response & { cookies: { set: (n: string, v: string) => void } }) => {
    res.cookies.set('sb-x-auth-token', 'renovada')
    return res
  })
  refreshSession.mockResolvedValue({ userId, apply })
  return apply
}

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

test('el matcher excluye /_vercel/ (Analytics y Speed Insights llegan a Vercel también en la plataforma)', async () => {
  const m = (url: string) => unstable_doesMiddlewareMatch({ config, url })
  expect(m('/_vercel/insights/script.js')).toBe(false)
  expect(m('/_vercel/insights/view')).toBe(false)
  expect(m('/_vercel/speed-insights/script.js')).toBe(false)
  expect(m('/_vercel/speed-insights/vitals')).toBe(false)
  // Solo el prefijo exacto: rutas parecidas siguen pasando por el proxy.
  expect(m('/_vercel')).toBe(true)
  expect(m('/_vercelx/insights')).toBe(true)
  expect(m('/x/_vercel/insights')).toBe(true)
  // Sin la exclusión, la plataforma los reescribiría a 404 (rutas desconocidas): sigue así si se llamara al proxy.
  const res = await proxy(req('http://panel.localhost:3000/_vercel/insights/view'))
  expect(res.headers.get('x-middleware-rewrite')).toBeTruthy()
})

describe('panel /admin', () => {
  beforeEach(() => resolveTenant.mockResolvedValue({ id: REAL, status: 'active' }))

  test('rutas públicas no refrescan sesión', async () => {
    await proxy(req('http://demo.localhost:3000/D001-lista'))
    await proxy(req('http://demo.localhost:3000/administrador'))
    expect(refreshSession).not.toHaveBeenCalled()
  })

  test('host desconocido en /admin: rewrite sin tocar la sesión', async () => {
    resolveTenant.mockResolvedValue(null)
    const res = await proxy(req('http://nadie.localhost:3000/admin'))
    expect(res.headers.get('x-middleware-rewrite')).toContain('/not-configured')
    expect(refreshSession).not.toHaveBeenCalled()
  })

  test('sin sesión: GET /admin → login (sin next para la portada)', async () => {
    const apply = session(null)
    const res = await proxy(req('http://demo.localhost:3000/admin'))
    expect(res.status).toBe(307)
    expect(new URL(res.headers.get('location')!).pathname + new URL(res.headers.get('location')!).search).toBe('/admin/login')
    expect(apply).toHaveBeenCalled()
  })

  test('sin sesión: GET /admin/rifas?x=1 → login con next', async () => {
    session(null)
    const res = await proxy(req('http://demo.localhost:3000/admin/rifas?x=1'))
    const loc = new URL(res.headers.get('location')!)
    expect(loc.host).toBe('demo.localhost:3000')
    expect(loc.pathname).toBe('/admin/login')
    expect(loc.searchParams.get('next')).toBe('/admin/rifas?x=1')
  })

  test('sin sesión: login y aceptar pasan, con x-tenant-id y x-admin-path propios', async () => {
    session(null)
    for (const path of ['/admin/login?e=sin-acceso', '/admin/aceptar?token_hash=abc&type=invite']) {
      const r = new NextRequest('http://demo.localhost:3000' + path, {
        headers: { 'x-tenant-id': SPOOF, 'x-admin-path': '/evil' },
      })
      const res = await proxy(r)
      expect(res.headers.get('location')).toBeNull()
      expect(forwarded(res, 'x-tenant-id')).toBe(REAL)
      expect(forwarded(res, 'x-admin-path')).toBe(path)
    }
  })

  test('sin sesión: POST (Server Action) no se redirige; decide requireMember', async () => {
    session(null)
    const res = await proxy(new NextRequest('http://demo.localhost:3000/admin/rifas', { method: 'POST' }))
    expect(res.headers.get('location')).toBeNull()
    expect(forwarded(res, 'x-tenant-id')).toBe(REAL)
  })

  test('con sesión: pasa y copia las cookies renovadas a la respuesta', async () => {
    const apply = session('user-1')
    const res = await proxy(req('http://demo.localhost:3000/admin/boletos'))
    expect(res.headers.get('location')).toBeNull()
    expect(apply).toHaveBeenCalledTimes(1)
    expect(res.headers.get('set-cookie')).toContain('sb-x-auth-token=renovada')
    expect(forwarded(res, 'x-tenant-id')).toBe(REAL)
  })

  test('x-admin-path enviado por el navegador se elimina fuera del panel', async () => {
    const r = new NextRequest('http://demo.localhost:3000/', { headers: { 'x-admin-path': '/admin' } })
    const res = await proxy(r)
    expect(forwarded(res, 'x-admin-path')).toBeNull()
  })
})

test('redirect de Server Action (Host loopback + X-Forwarded-Host): resuelve el cliente reenviado', async () => {
  resolveTenant.mockResolvedValue({ id: REAL, status: 'active' })
  refreshSession.mockResolvedValue({ userId: 'u1', apply: (r: Response) => r })
  const r = new NextRequest('http://localhost:3000/admin', {
    headers: { host: 'localhost:3000', 'x-forwarded-host': 'demo.localhost:3000', 'x-tenant-id': SPOOF },
  })
  const res = await proxy(r)
  expect(resolveTenant).toHaveBeenCalledWith({ kind: 'slug', slug: 'demo' })
  expect(forwarded(res, 'x-tenant-id')).toBe(REAL)
})

describe('dominio de plataforma', () => {
  beforeEach(() => vi.stubEnv('PLATFORM_DOMAIN', 'panel.localhost'))
  afterEach(() => vi.unstubAllEnvs())

  const P = 'http://panel.localhost:3000'

  test('/ → landing interna, sin x-tenant-id y sin resolver cliente ni sesión', async () => {
    const res = await proxy(req(`${P}/`))
    expect(new URL(res.headers.get('x-middleware-rewrite')!).pathname).toBe('/plataforma')
    expect(forwarded(res, 'x-tenant-id')).toBeNull()
    expect(resolveTenant).not.toHaveBeenCalled()
    expect(refreshSession).not.toHaveBeenCalled()
  })

  test.each(['/admin', '/admin/login', '/D001', '/D001-lista', '/api/reserve', '/api/raffles/x/bitmap', '/pagos', '/plataforma', '/not-configured'])(
    '%s → 404 (rewrite a una ruta inexistente)',
    async (path) => {
      const res = await proxy(req(`${P}${path}`))
      expect(new URL(res.headers.get('x-middleware-rewrite')!).pathname).toBe('/no-encontrado/404')
      expect(forwarded(res, 'x-tenant-id')).toBeNull()
      expect(resolveTenant).not.toHaveBeenCalled()
    },
  )

  test('archivos de public/ pasan sin x-tenant-id', async () => {
    const res = await proxy(req(`${P}/file.svg`))
    expect(res.headers.get('x-middleware-rewrite')).toBeNull()
    expect(forwarded(res, 'x-tenant-id')).toBeNull()
  })

  test.each(['/x.png', '/apple-touch-icon.png', '/robots.txt', '/fonts/file.svg'])('%s (con punto, no está en public/) → 404', async (path) => {
    const res = await proxy(req(`${P}${path}`))
    expect(new URL(res.headers.get('x-middleware-rewrite')!).pathname).toBe('/no-encontrado/404')
  })

  test('sin sesión: GET /super/clientes?q=a → /super/login con next', async () => {
    const apply = session(null)
    const res = await proxy(req(`${P}/super/clientes?q=a`))
    const loc = new URL(res.headers.get('location')!)
    expect(loc.host).toBe('panel.localhost:3000')
    expect(loc.pathname).toBe('/super/login')
    expect(loc.searchParams.get('next')).toBe('/super/clientes?q=a')
    expect(apply).toHaveBeenCalled()
  })

  test('sin sesión: GET /super → login sin next', async () => {
    session(null)
    const res = await proxy(req(`${P}/super`))
    const loc = new URL(res.headers.get('location')!)
    expect(loc.pathname + loc.search).toBe('/super/login')
  })

  test('sin sesión: /super/login y POST pasan; x-super-path propio, sin x-tenant-id', async () => {
    session(null)
    const login = await proxy(
      new NextRequest(`${P}/super/login?e=sin-acceso`, { headers: { 'x-tenant-id': SPOOF, 'x-super-path': '/evil' } }),
    )
    expect(login.headers.get('location')).toBeNull()
    expect(forwarded(login, 'x-super-path')).toBe('/super/login?e=sin-acceso')
    expect(forwarded(login, 'x-tenant-id')).toBeNull()
    const post = await proxy(new NextRequest(`${P}/super/clientes/nuevo`, { method: 'POST' }))
    expect(post.headers.get('location')).toBeNull()
  })

  test('con sesión: /super pasa y copia cookies renovadas', async () => {
    const apply = session('u1')
    const res = await proxy(req(`${P}/super/clientes`))
    expect(res.headers.get('location')).toBeNull()
    expect(apply).toHaveBeenCalledTimes(1)
    expect(forwarded(res, 'x-super-path')).toBe('/super/clientes')
  })

  test('redirect de Server Action (loopback + X-Forwarded-Host del dominio de plataforma)', async () => {
    session('u1')
    const r = new NextRequest('http://localhost:3000/super', {
      headers: { host: 'localhost:3000', 'x-forwarded-host': 'panel.localhost:3000' },
    })
    const res = await proxy(r)
    expect(resolveTenant).not.toHaveBeenCalled()
    expect(forwarded(res, 'x-super-path')).toBe('/super')
  })
})

describe('rutas de plataforma en un dominio de cliente', () => {
  beforeEach(() => resolveTenant.mockResolvedValue({ id: REAL, status: 'active' }))

  test.each(['/super', '/super/login', '/super/clientes', '/plataforma'])('%s → 404 sin tocar la sesión', async (path) => {
    const res = await proxy(req(`http://demo.localhost:3000${path}`))
    expect(new URL(res.headers.get('x-middleware-rewrite')!).pathname).toBe('/no-encontrado/404')
    expect(refreshSession).not.toHaveBeenCalled()
  })

  test('x-super-path del navegador se elimina', async () => {
    const res = await proxy(new NextRequest('http://demo.localhost:3000/', { headers: { 'x-super-path': '/super' } }))
    expect(forwarded(res, 'x-super-path')).toBeNull()
  })
})

describe('ruta de desarrollo /__dev/tenant-cache', () => {
  afterEach(() => vi.unstubAllEnvs())

  test('POST desde un host local (dev): vacía la caché del resolver y responde 204, sin resolver cliente', async () => {
    for (const url of ['http://demo.localhost:3000/__dev/tenant-cache', 'http://localhost:3000/__dev/tenant-cache']) {
      clearTenantResolverCache.mockClear()
      const res = await proxy(new NextRequest(url, { method: 'POST' }))
      expect(res.status).toBe(204)
      expect(clearTenantResolverCache).toHaveBeenCalledTimes(1)
    }
    expect(resolveTenant).not.toHaveBeenCalled()
  })

  test('GET o host no local: no se atiende (sigue el flujo normal)', async () => {
    resolveTenant.mockResolvedValue(null)
    await proxy(new NextRequest('http://demo.localhost:3000/__dev/tenant-cache'))
    await proxy(new NextRequest('http://rifas.example.com/__dev/tenant-cache', { method: 'POST' }))
    expect(clearTenantResolverCache).not.toHaveBeenCalled()
  })

  test('producción: nunca, ni con ALLOW_DEV_TENANT_HOSTS', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('ALLOW_DEV_TENANT_HOSTS', 'true')
    resolveTenant.mockResolvedValue(null)
    const res = await proxy(new NextRequest('http://demo.localhost:3000/__dev/tenant-cache', { method: 'POST' }))
    expect(res.status).not.toBe(204)
    expect(clearTenantResolverCache).not.toHaveBeenCalled()
  })
})

describe('404 reales del sitio público', () => {
  beforeEach(() => resolveTenant.mockResolvedValue({ id: REAL, status: 'active' }))
  const D = 'http://demo.localhost:3000'
  const rewritten = (res: Response) => {
    const r = res.headers.get('x-middleware-rewrite')
    return r ? new URL(r).pathname : null
  }

  test.each(['/D001-lista', '/d001-LISTA', '/D001-verificador', '/D001-boleto'])('%s (rifa publicada) pasa', async (path) => {
    const res = await proxy(req(D + path))
    expect(rewritten(res)).toBeNull()
    expect(forwarded(res, 'x-tenant-id')).toBe(REAL)
    expect(getTenantSite).toHaveBeenCalledTimes(1)
    expect(getTenantSite).toHaveBeenCalledWith(REAL)
  })

  test.each(['/ZZZ-lista', '/D001-gracias', '/D001-otra', '/D001', '/Dt001-lista', '/apple-touch-icon.png', '/%E0%A4%A-lista'])(
    '%s → 404 con x-tenant-id (tema del cliente) tras refrescar una vez',
    async (path) => {
      const res = await proxy(req(D + path))
      expect(rewritten(res)).toBe('/no-encontrado/404')
      expect(forwarded(res, 'x-tenant-id')).toBe(REAL)
      expect(getTenantSite.mock.calls).toEqual([[REAL], [REAL, 5_000]])
    },
  )

  test('rifa recién publicada (no está en la caché): el refresco la encuentra → pasa', async () => {
    getTenantSite.mockResolvedValueOnce(site(['D001'])).mockResolvedValueOnce(site(['D001', 'NUEVA']))
    const res = await proxy(req(`${D}/NUEVA-lista`))
    expect(rewritten(res)).toBeNull()
  })

  test('alias de origen solo si el cliente los habilita', async () => {
    getTenantSite.mockResolvedValue(site(['D001'], { sourceAliasesEnabled: true }))
    expect(rewritten(await proxy(req(`${D}/Dt001-lista`)))).toBeNull()
    expect(rewritten(await proxy(req(`${D}/Dt001-verificador`)))).toBe('/no-encontrado/404')
  })

  test('/ruleta: 404 si no es pública; pasa si lo es', async () => {
    expect(rewritten(await proxy(req(`${D}/ruleta`)))).toBe('/no-encontrado/404')
    getTenantSite.mockResolvedValue(site([], { roulettePublic: true }))
    expect(rewritten(await proxy(req(`${D}/ruleta?rifa=D001`)))).toBeNull()
  })

  test.each(['/', '/pagos', '/agotados', '/cerrado', '/aviso-privacidad', '/file.svg', '/api/reserve', '/x/y'])(
    '%s no consulta las rifas',
    async (path) => {
      const res = await proxy(req(D + path))
      expect(rewritten(res)).toBeNull()
      expect(getTenantSite).not.toHaveBeenCalled()
    },
  )

  test('si la base falla, la request sigue (decide la página)', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    getTenantSite.mockRejectedValue(new Error('caída'))
    const res = await proxy(req(`${D}/ZZZ-lista`))
    expect(rewritten(res)).toBeNull()
    expect(forwarded(res, 'x-tenant-id')).toBe(REAL)
    err.mockRestore()
  })
})

describe('chequeo de salud /api/health', () => {
  beforeEach(() => vi.stubEnv('PLATFORM_DOMAIN', 'panel.localhost'))
  afterEach(() => vi.unstubAllEnvs())

  test.each(['http://panel.localhost:3000', 'http://demo.localhost:3000', 'http://nadie.localhost:3000'])(
    '%s/api/health pasa sin resolver cliente, sin 404 y sin x-tenant-id',
    async (origin) => {
      const res = await proxy(req(`${origin}/api/health`))
      expect(res.headers.get('x-middleware-rewrite')).toBeNull()
      expect(res.headers.get('x-middleware-next')).toBe('1')
      expect(forwarded(res, 'x-tenant-id')).toBeNull()
      expect(resolveTenant).not.toHaveBeenCalled()
      expect(refreshSession).not.toHaveBeenCalled()
    },
  )

  test('x-tenant-id / x-admin-path / x-super-path falsificados se eliminan', async () => {
    for (const origin of ['http://panel.localhost:3000', 'http://demo.localhost:3000']) {
      const res = await proxy(
        new NextRequest(`${origin}/api/health`, {
          headers: { 'x-tenant-id': SPOOF, 'x-admin-path': '/admin/x', 'x-super-path': '/super/x', 'user-agent': 'monitor' },
        }),
      )
      expect(forwarded(res, 'x-tenant-id')).toBeNull()
      expect(forwarded(res, 'x-admin-path')).toBeNull()
      expect(forwarded(res, 'x-super-path')).toBeNull()
      expect(forwarded(res, 'user-agent')).toBe('monitor')
    }
  })

  test('solo la ruta exacta: /api/health/x en la plataforma sigue siendo 404', async () => {
    const res = await proxy(req('http://panel.localhost:3000/api/health/x'))
    expect(new URL(res.headers.get('x-middleware-rewrite')!).pathname).toBe('/no-encontrado/404')
  })
})
