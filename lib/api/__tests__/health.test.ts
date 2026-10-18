export {}

const query = { select: vi.fn(), limit: vi.fn(), abortSignal: vi.fn() }
const from = vi.fn()
const createServiceClient = vi.fn()
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => createServiceClient() }))

const { appVersion, handleHealth } = await import('@/lib/api/health')
const pkg = (await import('@/package.json')).default

let result: Promise<{ error: unknown }>

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  result = Promise.resolve({ error: null })
  query.select.mockReturnValue(query)
  query.limit.mockReturnValue(query)
  query.abortSignal.mockImplementation(() => result)
  from.mockReturnValue(query)
  createServiceClient.mockReset()
  createServiceClient.mockReturnValue({ from })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

test('base disponible: 200 { ok, version, db: ok }, sin caché y con lectura HEAD de una fila', async () => {
  vi.stubEnv('VERCEL_GIT_COMMIT_SHA', 'abc123')
  const res = await handleHealth()
  expect(res.status).toBe(200)
  expect(res.headers.get('cache-control')).toBe('no-store')
  expect(await res.json()).toEqual({ ok: true, version: 'abc123', db: 'ok' })
  expect(from).toHaveBeenCalledWith('tenants')
  expect(query.select).toHaveBeenCalledWith('id', { head: true })
  expect(query.limit).toHaveBeenCalledWith(1)
})

test('error de la base: 503 con db: error (sin detalles del error)', async () => {
  result = Promise.resolve({ error: { message: 'connection refused secreto' } })
  const res = await handleHealth()
  expect(res.status).toBe(503)
  const body = await res.json()
  expect(body).toEqual({ ok: false, version: expect.any(String), db: 'error' })
  expect(JSON.stringify(body)).not.toContain('secreto')
})

test('excepción (timeout, variables faltantes): 503', async () => {
  createServiceClient.mockImplementation(() => {
    throw new Error('Variables de entorno faltantes o inválidas: SUPABASE_URL')
  })
  const res = await handleHealth()
  expect(res.status).toBe(503)
  expect((await res.json()).db).toBe('error')
})

test('promesa rechazada: 503', async () => {
  result = Promise.reject(new Error('AbortError'))
  expect((await handleHealth()).status).toBe(503)
})

test('HEAD: mismo status, sin cuerpo', async () => {
  const res = await handleHealth('HEAD')
  expect(res.status).toBe(200)
  expect(await res.text()).toBe('')
})

test('versión: SHA de Vercel o la de package.json', () => {
  expect(appVersion({ VERCEL_GIT_COMMIT_SHA: 'deadbeef' })).toBe('deadbeef')
  expect(appVersion({})).toBe(pkg.version)
})
