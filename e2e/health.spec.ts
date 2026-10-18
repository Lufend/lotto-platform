import { test, expect } from '@playwright/test'
import { PLATFORM_URL } from './admin-helpers'

// GET /api/health (ops/README.md §2): 200 con versión y estado de la BD en el dominio de plataforma, en un
// cliente y en un host desconocido; sin datos de clientes ni caché.
for (const origin of [PLATFORM_URL, 'http://demo.localhost:3000', 'http://nadie-e2e.localhost:3000']) {
  test(`salud en ${origin}`, async ({ request }) => {
    const res = await request.get(`${origin}/api/health`)
    expect(res.status()).toBe(200)
    expect(res.headers()['cache-control']).toContain('no-store')
    const body = await res.json()
    expect(Object.keys(body).sort()).toEqual(['db', 'ok', 'version'])
    expect(body).toMatchObject({ ok: true, db: 'ok' })
    expect(typeof body.version).toBe('string')
    expect(body.version.length).toBeGreaterThan(0)
  })
}

test('HEAD /api/health: 200 sin cuerpo', async ({ request }) => {
  const res = await request.head(`${PLATFORM_URL}/api/health`)
  expect(res.status()).toBe(200)
  expect(await res.text()).toBe('')
})
