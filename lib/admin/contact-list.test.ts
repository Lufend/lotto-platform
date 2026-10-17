import { contactSearch, escapeLike, MAX_SEARCH_TOKENS, stripAccents } from '@/lib/admin/contact-list'

test('escapeLike: %, _ y \\ quedan literales', () => {
  expect(escapeLike('50%')).toBe('50\\%')
  expect(escapeLike('a_b')).toBe('a\\_b')
  expect(escapeLike('c\\d')).toBe('c\\\\d')
  expect(escapeLike('juan')).toBe('juan')
})

test('contactSearch: teléfono válido → exacto', () => {
  expect(contactSearch('899 000 8888')).toEqual({ phone: '8990008888' })
})

test('contactSearch: nombre completo → palabras (AND), sin duplicados', () => {
  expect(contactSearch('  Juan   Pérez ')).toEqual({ tokens: ['Juan', 'Perez'] })
  expect(contactSearch('ana ana')).toEqual({ tokens: ['ana'] })
})

test('contactSearch: comodines escapados; separadores de PostgREST y * se quitan', () => {
  expect(contactSearch('50% a_b')).toEqual({ tokens: ['50\\%', 'a\\_b'] })
  expect(contactSearch('x,y(z)"w"*')).toEqual({ tokens: ['x', 'y', 'z', 'w'] })
  expect(contactSearch('*,()')).toBeNull()
  expect(contactSearch('')).toBeNull()
})

test('contactSearch: máximo de palabras', () => {
  const r = contactSearch('a b c d e f g')
  expect(r && 'tokens' in r && r.tokens).toHaveLength(MAX_SEARCH_TOKENS)
})

test('contactSearch: sin acentos (como unaccent en search_name)', () => {
  expect(contactSearch('PÉREZ Núñez')).toEqual({ tokens: ['PEREZ', 'Nunez'] })
  expect(contactSearch('perez pérez')).toEqual({ tokens: ['perez'] })
  expect(stripAccents('Güémez')).toBe('Guemez')
})
