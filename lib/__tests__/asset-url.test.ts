import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { hasForeignNewImage, isPublicAssetUrl, keptOrPublicAssetUrl, publicAssetUrl } from '../admin/asset-url'
import { brandSchemaFor, emptyRaffle, raffleSchemaFor } from '../admin/schemas'

const T = '11111111-2222-4333-8444-555555555555'
const OTHER = '99999999-2222-4333-8444-555555555555'
const BASE = 'https://proj.supabase.co'
const url = (tenant = T, rest = 'prize/0f8fad5b-d9cb-469f-a165-70867728950e.jpg', base = BASE) =>
  `${base}/storage/v1/object/public/public-assets/${tenant}/${rest}`

beforeEach(() => vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', `${BASE}/`))
afterEach(() => vi.unstubAllEnvs())

describe('isPublicAssetUrl', () => {
  test('acepta el bucket propio del proyecto (con o sin cliente indicado)', () => {
    expect(isPublicAssetUrl(url())).toBe(true)
    expect(isPublicAssetUrl(url(), T)).toBe(true)
    const L = 'abcdef12-2222-4333-8444-555555555555'
    expect(isPublicAssetUrl(url(L.toUpperCase()), L)).toBe(false)
    expect(isPublicAssetUrl(url(L), L.toUpperCase())).toBe(true)
  })

  test.each([
    ['otro host', url(T, undefined, 'https://evil.test')],
    ['http', url(T, undefined, 'http://proj.supabase.co')],
    ['otro bucket', url().replace('/public-assets/', '/proofs/')],
    ['sin cliente', `${BASE}/storage/v1/object/public/public-assets/logo/a.png`],
    ['con ..', url(T, '../x/a.png')],
    ['con consulta', url() + '?x=1'],
    ['vacía', ''],
  ])('rechaza %s', (_n, u) => {
    expect(isPublicAssetUrl(u)).toBe(false)
  })

  test('rechaza la URL de otro cliente si se indica el cliente', () => {
    expect(isPublicAssetUrl(url(OTHER), T)).toBe(false)
    expect(isPublicAssetUrl(url(OTHER))).toBe(true)
  })

  test('sin NEXT_PUBLIC_SUPABASE_URL no acepta nada', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '')
    expect(isPublicAssetUrl(url())).toBe(false)
  })

  test('≤ 1000 caracteres', () => {
    expect(isPublicAssetUrl(url(T, 'prize/' + 'a'.repeat(1000) + '.jpg'))).toBe(false)
  })
})

test('publicAssetUrl (zod) usa la misma regla', () => {
  expect(publicAssetUrl.safeParse(url()).success).toBe(true)
  const r = publicAssetUrl.safeParse('https://x.test/a.png')
  expect(r.success).toBe(false)
  expect(r.error?.issues[0].message).toMatch(/Sube la imagen/)
})

describe('solo se validan las imágenes que cambian', () => {
  const LEGACY = 'https://legacy.test/premio.jpg'

  test('keptOrPublicAssetUrl: el valor guardado pasa; otro externo no', () => {
    const z = keptOrPublicAssetUrl([LEGACY, null])
    expect(z.safeParse(LEGACY).success).toBe(true)
    expect(z.safeParse(url()).success).toBe(true)
    expect(z.safeParse('https://x.test/otra.png').success).toBe(false)
  })

  test('hasForeignNewImage: solo las nuevas deben ser del cliente', () => {
    expect(hasForeignNewImage([LEGACY, url()], [LEGACY], T)).toBe(false)
    expect(hasForeignNewImage([LEGACY, url(OTHER)], [LEGACY], T)).toBe(true)
    expect(hasForeignNewImage([null], [null], T)).toBe(false)
    expect(hasForeignNewImage([LEGACY], [], T)).toBe(true)
  })

  test('raffleSchemaFor / brandSchemaFor: URLs antiguas guardadas no bloquean el guardado', () => {
    const base = { ...emptyRaffle(), code: 'X1', name: 'X', title: 'X', prize_images: [LEGACY, url()], ticket_prize_image: LEGACY }
    expect(raffleSchemaFor({ prize_images: [LEGACY], ticket_prize_image: LEGACY }).safeParse(base).success).toBe(true)
    expect(raffleSchemaFor({ prize_images: [], ticket_prize_image: null }).safeParse(base).success).toBe(false)
    const brand = { name: 'X', logo_url: LEGACY, brand_color: '#CB3C35', invert_color: false }
    expect(brandSchemaFor(LEGACY).safeParse(brand).success).toBe(true)
    expect(brandSchemaFor(null).safeParse(brand).success).toBe(false)
  })
})
