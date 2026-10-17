import {
  addVercelDomain,
  addVercelDomainWithWww,
  getVercelDomain,
  removeVercelDomain,
  removeVercelDomainWithWww,
  vercelDnsRows,
} from '@/lib/super/vercel'

// Nunca se llama a la API real: `fetch` simulado y variables de entorno ficticias.
const fetchMock = vi.fn()

function reply(status: number, body: unknown) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  vi.stubEnv('VERCEL_API_TOKEN', 'tok-falso')
  vi.stubEnv('VERCEL_PROJECT_ID', 'prj_falso')
  vi.stubEnv('VERCEL_TEAM_ID', '')
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

test('añadir: POST v10 con token, cuerpo {name} y registros de verificación', async () => {
  fetchMock.mockResolvedValueOnce(
    reply(200, {
      name: 'rifas.cliente.mx',
      apexName: 'cliente.mx',
      verified: false,
      verification: [{ type: 'TXT', domain: '_vercel.cliente.mx', value: 'vc-domain-verify=abc', reason: 'pending' }],
    }),
  )
  const r = await addVercelDomain('rifas.cliente.mx')
  expect(r).toEqual({
    status: 'added',
    apexName: 'cliente.mx',
    verified: false,
    verification: [{ type: 'TXT', domain: '_vercel.cliente.mx', value: 'vc-domain-verify=abc' }],
  })
  const [url, init] = fetchMock.mock.calls[0]
  expect(url).toBe('https://api.vercel.com/v10/projects/prj_falso/domains')
  expect(init.method).toBe('POST')
  expect(init.headers.Authorization).toBe('Bearer tok-falso')
  expect(JSON.parse(init.body)).toEqual({ name: 'rifas.cliente.mx' })
})

test('añadir con VERCEL_TEAM_ID: agrega ?teamId=', async () => {
  vi.stubEnv('VERCEL_TEAM_ID', 'team_x')
  fetchMock.mockResolvedValueOnce(reply(200, { name: 'a.mx', verified: true }))
  const r = await addVercelDomain('a.mx')
  expect(r.status).toBe('added')
  expect(r.verification).toEqual([])
  expect(fetchMock.mock.calls[0][0]).toBe('https://api.vercel.com/v10/projects/prj_falso/domains?teamId=team_x')
})

test('existente (409) en este proyecto → exists con los datos del GET', async () => {
  fetchMock
    .mockResolvedValueOnce(reply(409, { error: { code: 'domain_already_in_use', message: 'x' } }))
    .mockResolvedValueOnce(reply(200, { name: 'a.mx', apexName: 'a.mx', verified: true, verification: [] }))
  const r = await addVercelDomain('a.mx')
  expect(r).toEqual({ status: 'exists', apexName: 'a.mx', verified: true, verification: [] })
  const [url, init] = fetchMock.mock.calls[1]
  expect(url).toBe('https://api.vercel.com/v9/projects/prj_falso/domains/a.mx')
  expect(init.method).toBe('GET')
})

test('existente (409) en otro proyecto → error', async () => {
  fetchMock
    .mockResolvedValueOnce(reply(409, { error: { code: 'domain_already_in_use' } }))
    .mockResolvedValueOnce(reply(404, { error: { code: 'not_found' } }))
  const r = await addVercelDomain('a.mx')
  expect(r.status).toBe('error')
  expect(r.message).toMatch(/otro proyecto/)
})

test('sin token → skipped sin llamar a fetch', async () => {
  vi.stubEnv('VERCEL_API_TOKEN', '')
  expect(await addVercelDomain('a.mx')).toEqual({ status: 'skipped' })
  expect(await getVercelDomain('a.mx')).toEqual({ status: 'skipped' })
  expect(await removeVercelDomain('a.mx')).toEqual({ status: 'skipped' })
  expect(fetchMock).not.toHaveBeenCalled()
})

test('token sin VERCEL_PROJECT_ID → error de configuración sin llamar a fetch', async () => {
  vi.stubEnv('VERCEL_PROJECT_ID', '')
  const r = await addVercelDomain('a.mx')
  expect(r.status).toBe('error')
  expect(fetchMock).not.toHaveBeenCalled()
})

test('error de la API (400/500) → error; el log no incluye el token', async () => {
  fetchMock.mockResolvedValueOnce(reply(400, { error: { code: 'invalid_domain', message: 'bad' } }))
  const r = await addVercelDomain('a.mx')
  expect(r.status).toBe('error')
  expect(r.message).toBeTruthy()
  const logged = JSON.stringify((console.error as unknown as { mock: { calls: unknown[] } }).mock.calls)
  expect(logged).toContain('invalid_domain')
  expect(logged).not.toContain('tok-falso')
})

test('falla de red → error', async () => {
  fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'))
  expect((await addVercelDomain('a.mx')).status).toBe('error')
})

test('quitar: DELETE v9; 404 cuenta como quitado', async () => {
  fetchMock.mockResolvedValueOnce(reply(200, {})).mockResolvedValueOnce(reply(404, { error: { code: 'not_found' } }))
  expect(await removeVercelDomain('a.mx')).toEqual({ status: 'removed' })
  expect(await removeVercelDomain('a.mx')).toEqual({ status: 'removed' })
  expect(fetchMock.mock.calls[0][1].method).toBe('DELETE')
  expect(fetchMock.mock.calls[0][0]).toBe('https://api.vercel.com/v9/projects/prj_falso/domains/a.mx')
})

describe('variante www. del dominio raíz', () => {
  test('dominio raíz: agrega también www. con redirección 308 y devuelve sus registros DNS', async () => {
    fetchMock
      .mockResolvedValueOnce(reply(200, { name: 'cliente.mx', apexName: 'cliente.mx', verified: true }))
      .mockResolvedValueOnce(
        reply(200, {
          name: 'www.cliente.mx',
          apexName: 'cliente.mx',
          verified: false,
          verification: [{ type: 'TXT', domain: '_vercel.cliente.mx', value: 'vc-domain-verify=www' }],
        }),
      )
    const { main, www } = await addVercelDomainWithWww('cliente.mx')
    expect(main.status).toBe('added')
    expect(www).toEqual({
      domain: 'www.cliente.mx',
      result: expect.objectContaining({ status: 'added', apexName: 'cliente.mx' }),
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ name: 'cliente.mx' })
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ name: 'www.cliente.mx', redirect: 'cliente.mx', redirectStatusCode: 308 })
    expect(vercelDnsRows('cliente.mx', main, www)).toEqual([
      { type: 'A', name: '@', value: '76.76.21.21' },
      { type: 'CNAME', name: 'www', value: 'cname.vercel-dns.com' },
      { type: 'TXT', name: '_vercel.cliente.mx', value: 'vc-domain-verify=www' },
    ])
  })

  test('subdominio: no agrega www.', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { name: 'rifas.cliente.mx', apexName: 'cliente.mx', verified: true }))
    const { main, www } = await addVercelDomainWithWww('rifas.cliente.mx')
    expect(main.status).toBe('added')
    expect(www).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(vercelDnsRows('rifas.cliente.mx', main, www)).toEqual([{ type: 'CNAME', name: 'rifas', value: 'cname.vercel-dns.com' }])
  })

  test('error del dominio principal: no intenta www.; sin token: skipped sin llamadas', async () => {
    fetchMock.mockResolvedValueOnce(reply(500, { error: { code: 'x' } }))
    expect(await addVercelDomainWithWww('cliente.mx')).toEqual({ main: expect.objectContaining({ status: 'error' }), www: null })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    vi.stubEnv('VERCEL_API_TOKEN', '')
    expect(await addVercelDomainWithWww('cliente.mx')).toEqual({ main: { status: 'skipped' }, www: null })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  test('www. falla: el principal sigue agregado y el error de www. se reporta', async () => {
    fetchMock
      .mockResolvedValueOnce(reply(200, { name: 'cliente.mx', apexName: 'cliente.mx', verified: true }))
      .mockResolvedValueOnce(reply(500, { error: { code: 'boom' } }))
    const { main, www } = await addVercelDomainWithWww('cliente.mx')
    expect(main.status).toBe('added')
    expect(www?.result.status).toBe('error')
    expect(vercelDnsRows('cliente.mx', main, www)).toEqual([{ type: 'A', name: '@', value: '76.76.21.21' }])
  })

  test('quitar: también la variante www. (404 = ya no estaba)', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, {})).mockResolvedValueOnce(reply(404, { error: { code: 'not_found' } }))
    expect(await removeVercelDomainWithWww('cliente.mx')).toEqual({ status: 'removed' })
    expect(fetchMock.mock.calls.map((c) => [c[1].method, c[0]])).toEqual([
      ['DELETE', 'https://api.vercel.com/v9/projects/prj_falso/domains/cliente.mx'],
      ['DELETE', 'https://api.vercel.com/v9/projects/prj_falso/domains/www.cliente.mx'],
    ])
  })
})
