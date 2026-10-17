import { describe, expect, test } from 'vitest'
import { drawKey, newestUnseen, parseDraws, winnerBannerText } from '@/lib/domain/roulette'

const d = (number: number, created_at: string, sign = 0) => ({ number, sign, holder_masked: 'JUA*** PÉR***', created_at })

describe('parseDraws', () => {
  test('acepta filas válidas y descarta las demás', () => {
    expect(parseDraws(null)).toEqual([])
    expect(parseDraws({})).toEqual([])
    expect(
      parseDraws([d(7, '2026-10-16T00:00:00Z'), { number: '7', sign: 0, created_at: 'x' }, null, { number: 1, sign: 0, created_at: 'y' }]),
    ).toEqual([d(7, '2026-10-16T00:00:00Z'), { number: 1, sign: 0, holder_masked: '', created_at: 'y' }])
  })
})

describe('newestUnseen', () => {
  const a = d(10, '2026-10-16T00:00:01Z')
  const b = d(20, '2026-10-16T00:00:02Z')
  test('primera carga: no anima', () => {
    expect(newestUnseen([b, a], null)).toBeNull()
  })
  test('sin cambios → null; giro nuevo → el más reciente', () => {
    expect(newestUnseen([a], drawKey(a))).toBeNull()
    expect(newestUnseen([b, a], drawKey(a))).toEqual(b)
    expect(newestUnseen([], drawKey(a))).toBeNull()
  })
  test('mismo número a otra hora o con otro signo es otro giro', () => {
    expect(newestUnseen([d(10, '2026-10-16T00:00:09Z')], drawKey(a))).not.toBeNull()
    expect(newestUnseen([d(10, '2026-10-16T00:00:01Z', 3)], drawKey(a))).not.toBeNull()
  })
  test('se borró el último giro: el anterior no se vuelve a animar; uno nuevo después sí', () => {
    expect(newestUnseen([a], drawKey(b))).toBeNull()
    expect(newestUnseen([], drawKey(b))).toBeNull()
    const c = d(30, '2026-10-16T00:00:03Z')
    expect(newestUnseen([c, a], drawKey(b))).toEqual(c)
    // Sin giros vistos (lista vacía al cargar) cualquier giro es nuevo.
    expect(newestUnseen([a], '')).toEqual(a)
  })
})

test('winnerBannerText', () => {
  expect(winnerBannerText('01234', 'JUA*** PÉR***')).toBe('GANADOR: 01234 — JUA*** PÉR***')
  expect(winnerBannerText('01234', 'Número no vendido')).toBe('GANADOR: 01234 — Número no vendido')
  expect(winnerBannerText('01234', null)).toBe('GANADOR: 01234')
})
