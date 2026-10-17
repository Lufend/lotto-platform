import { isOpenSuperPath, isPlatformOnlyPath, isSuperPath, safeSuperNext, superLoginUrl } from '@/lib/super/paths'

test.each(['/super', '/super/clientes', '/super/clientes/nuevo?x=1'])('safeSuperNext acepta %s', (p) => expect(safeSuperNext(p)).toBe(p))

test.each([null, '', '/', '/admin', '/superman', '/super/login', '//evil.com/super', 'https://evil.com/super', '/super/../admin', '/super\\x'])(
  'safeSuperNext rechaza %j',
  (p) => expect(safeSuperNext(p)).toBeNull(),
)

test('superLoginUrl', () => {
  expect(superLoginUrl('/super/clientes?q=a')).toBe('/super/login?next=%2Fsuper%2Fclientes%3Fq%3Da')
  expect(superLoginUrl('/super')).toBe('/super/login')
  expect(superLoginUrl('/admin')).toBe('/super/login')
  expect(superLoginUrl(null)).toBe('/super/login')
})

test('isSuperPath / isOpenSuperPath / isPlatformOnlyPath', () => {
  expect(isSuperPath('/super')).toBe(true)
  expect(isSuperPath('/superman')).toBe(false)
  expect(isOpenSuperPath('/super/login')).toBe(true)
  expect(isOpenSuperPath('/super/aceptar')).toBe(true)
  expect(isOpenSuperPath('/super/aceptar/confirmar')).toBe(true)
  expect(isOpenSuperPath('/super/recuperar')).toBe(true)
  expect(isOpenSuperPath('/super/clientes')).toBe(false)
  expect(isOpenSuperPath('/super')).toBe(false)
  expect(isPlatformOnlyPath('/plataforma')).toBe(true)
  expect(isPlatformOnlyPath('/plataformas')).toBe(false)
  expect(isPlatformOnlyPath('/D001')).toBe(false)
})
