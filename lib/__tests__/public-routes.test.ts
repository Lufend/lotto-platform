import { readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { needsSiteCheck, PUBLIC_FILES, publicPathExists, STATIC_PUBLIC_SEGMENTS, type TenantSite } from '@/lib/public-routes'

const root = process.cwd()

function filesUnder(dir: string, base = ''): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    const rel = `${base}/${name}`
    return statSync(full).isDirectory() ? filesUnder(full, rel) : [rel]
  })
}

const pageDirs = (dir: string) =>
  readdirSync(path.join(root, dir)).filter((n) => !n.startsWith('[') && statSync(path.join(root, dir, n)).isDirectory())

test('PUBLIC_FILES coincide con la carpeta public/', () => {
  expect([...PUBLIC_FILES].sort()).toEqual(filesUnder(path.join(root, 'public')).filter((f) => !f.endsWith('.DS_Store')).sort())
})

test('STATIC_PUBLIC_SEGMENTS coincide con app/(public)/<x> y app/not-configured', () => {
  expect([...STATIC_PUBLIC_SEGMENTS].sort()).toEqual([...pageDirs('app/(public)'), 'not-configured'].sort())
})

test('needsSiteCheck: solo /ruleta y las rutas de un segmento que atiende [slug]', () => {
  for (const p of ['/ruleta', '/D001-lista', '/ZZZ', '/x.png', '/D001-gracias']) expect(needsSiteCheck(p)).toBe(true)
  for (const p of ['/', '/pagos', '/agotados', '/cerrado', '/aviso-privacidad', '/not-configured', '/file.svg', '/a/b', '/ruleta/x'])
    expect(needsSiteCheck(p)).toBe(false)
})

describe('publicPathExists', () => {
  const site = (over: Partial<TenantSite> = {}): TenantSite => ({
    codes: new Set(['d001', 'rifa-1']),
    roulettePublic: false,
    sourceAliasesEnabled: false,
    ...over,
  })

  test('páginas de rifas publicadas (sin distinguir mayúsculas)', () => {
    for (const p of ['/D001-lista', '/d001-LISTA', '/D001-verificador', '/D001-boleto', '/rifa-1-lista', '/RIFA-1-boleto'])
      expect(publicPathExists(p, site())).toBe(true)
  })

  test('código inexistente, página desconocida o retirada, escape malformado → no existe', () => {
    for (const p of ['/ZZZ-lista', '/D001-gracias', '/D001-otra', '/D001', '/D001-', '/-lista', '/%E0%A4%A-lista', '/x.png'])
      expect(publicPathExists(p, site())).toBe(false)
  })

  test('escapes válidos se decodifican como en la página', () => {
    expect(publicPathExists('/D%30%301-lista', site())).toBe(true)
  })

  test('alias de origen solo con source_aliases_enabled y solo en lista', () => {
    expect(publicPathExists('/Dt001-lista', site())).toBe(false)
    expect(publicPathExists('/Dt001-lista', site({ sourceAliasesEnabled: true }))).toBe(true)
    expect(publicPathExists('/Ds001-lista', site({ sourceAliasesEnabled: true }))).toBe(true)
    expect(publicPathExists('/Dt001-verificador', site({ sourceAliasesEnabled: true }))).toBe(false)
  })

  test('/ruleta según roulette_public', () => {
    expect(publicPathExists('/ruleta', site())).toBe(false)
    expect(publicPathExists('/ruleta', site({ roulettePublic: true }))).toBe(true)
  })
})
