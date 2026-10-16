import { brandReadableOnWhite, themeVars } from '@/lib/theme'

test('themeVars con color de marca y contraste blanco', () => {
  expect(themeVars('#CB3C35', false)).toEqual({ '--brand': '#CB3C35', '--brand-contrast': '#FFFFFF', '--brand-soft': '#CB3C351A', '--brand-text': '#CB3C35' })
})

test('themeVars invertido usa contraste oscuro', () => {
  expect(themeVars('#F5D000', true)['--brand-contrast']).toBe('#111111')
})

test('themeVars normaliza #rgb y minúsculas; color inválido usa el default', () => {
  expect(themeVars('#abc', false)['--brand']).toBe('#AABBCC')
  expect(themeVars('rojo', false)['--brand']).toBe('#CB3C35')
})

test('brandReadableOnWhite: ≥ 3:1 contra blanco', () => {
  expect(brandReadableOnWhite('#CB3C35')).toBe(true)
  expect(brandReadableOnWhite('#F5D000')).toBe(false)
  expect(brandReadableOnWhite('#FFFFFF')).toBe(false)
  expect(brandReadableOnWhite('rojo')).toBe(false)
})

test('--brand-text: la marca si contrasta con blanco; si no, neutro oscuro', () => {
  expect(themeVars('#1D4ED8', false)['--brand-text']).toBe('#1D4ED8')
  expect(themeVars('#F5D000', true)['--brand-text']).toBe('#171717')
})
