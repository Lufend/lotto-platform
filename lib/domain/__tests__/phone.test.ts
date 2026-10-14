import { formatPhone, normalizePhone, waLink, whatsappCode } from '../phone'

test('normalizePhone', () => {
  expect(normalizePhone('+52 899 757 0034')).toBe('8997570034')
  expect(normalizePhone('899-757-0034')).toBe('8997570034')
  expect(normalizePhone('521 8997570034')).toBe('8997570034')
  expect(normalizePhone('757 0034')).toBeNull()
})
test('formatPhone', () => {
  expect(formatPhone('8997570034', 'north')).toBe('(899) 757 0034')
  expect(formatPhone('5512345678', 'center')).toBe('(55) 12 34 56 78')
})
test('whatsappCode y waLink', () => {
  expect(whatsappCode('52')).toBe('521'); expect(whatsappCode('521')).toBe('521')
  expect(whatsappCode('1')).toBe('1'); expect(whatsappCode('')).toBe('521')
  expect(waLink('8997570034', '52', 'Hola\nMundo'))
    .toBe('https://api.whatsapp.com/send?phone=5218997570034&text=Hola%0AMundo')
  expect(waLink('8997570034', '52')).toBe('https://api.whatsapp.com/send?phone=5218997570034')
})
