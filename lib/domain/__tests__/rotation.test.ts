import { pickSeller } from '../rotation'

test('pickSeller rota por minuto', () => {
  const s = ['A', 'B', 'C']
  const at = (m: number) => new Date(Date.UTC(2026, 9, 13, 18, m))
  expect(pickSeller(s, at(0))).toBe('A'); expect(pickSeller(s, at(1))).toBe('B')
  expect(pickSeller(s, at(3))).toBe('A'); expect(pickSeller(s, at(59))).toBe('C')
  expect(pickSeller([], at(5))).toBeNull()
})
