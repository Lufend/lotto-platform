import { digitAt, targetRotation, validWinnerKey } from '@/lib/domain/roulette-wheel'

describe('validWinnerKey', () => {
  const plain = { start_from: 1, total_tickets: 100, is_sign: false }
  const signs = { start_from: 0, total_tickets: 1000, is_sign: true }

  test.each([
    [plain, 1, 0, true],
    [plain, 100, 0, true],
    [plain, 0, 0, false],
    [plain, 101, 0, false],
    [plain, 5, 1, false],
    [plain, 5.5, 0, false],
    [plain, '5', 0, false],
    [signs, 0, 1, true],
    [signs, 999, 12, true],
    [signs, 10, 0, false],
    [signs, 10, 13, false],
    [signs, 1000, 3, false],
  ])('%o %s/%s → %s', (r, n, s, ok) => expect(validWinnerKey(r, n, s)).toBe(ok))
})

describe('targetRotation', () => {
  test.each([0, 1, 5, 9])('se detiene en el dígito %i y avanza al menos 6 vueltas', (d) => {
    for (const current of [0, 17, 2160, 3995]) {
      const r = targetRotation(current, d)
      expect(digitAt(r)).toBe(d)
      expect(r - current).toBeGreaterThanOrEqual(6 * 360)
      expect(r - current).toBeLessThan(7 * 360)
    }
  })

  test('acepta dígitos fuera de rango (módulo 10)', () => {
    expect(digitAt(targetRotation(0, 13))).toBe(3)
    expect(digitAt(targetRotation(0, -1))).toBe(9)
  })
})
