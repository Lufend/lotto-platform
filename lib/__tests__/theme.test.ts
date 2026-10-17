import { MIN_TEXT_CONTRAST, PANEL_DARKEST_BG, brandReadableOnWhite, contrastRatio, darkenUntil, panelBrandText, softOn, themeVars } from '@/lib/theme'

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

test('softOn: la marca al 10 % sobre blanco o sobre otro fondo', () => {
  expect(softOn('#CB3C35')).toBe('#FAEBEA')
  expect(softOn('#000000')).toBe('#E5E5E5')
  expect(softOn('#CB3C35', PANEL_DARKEST_BG)).toBe('#F1E2E1')
})

test('panelBrandText: ≥ 4.5:1 sobre blanco y sobre --brand-soft; conserva la marca si ya alcanza', () => {
  for (const brand of ['#CB3C35', '#1D4ED8', '#16A34A', '#7C3AED', '#EA580C']) {
    const text = panelBrandText(brand)
    expect(contrastRatio(text, softOn(brand))).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST)
    expect(contrastRatio(text, softOn(brand, PANEL_DARKEST_BG))).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST)
    expect(contrastRatio(text, '#FFFFFF')).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST)
  }
  expect(panelBrandText('#1E3A8A')).toBe('#1E3A8A')
  // La marca del demo (4.31:1 sobre su fondo suave) se oscurece un paso.
  expect(panelBrandText('#CB3C35')).not.toBe('#CB3C35')
  expect(panelBrandText('#F5D000')).toBe('#171717')
})

test('darkenUntil: devuelve negro si nada alcanza', () => {
  expect(darkenUntil('#333333', '#000000', 4.5)).toBe('#000000')
})
