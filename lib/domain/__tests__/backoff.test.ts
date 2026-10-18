import { backoffDelay } from '../backoff'

test('crece exponencialmente hasta el tope', () => {
  const max = () => 1
  expect([0, 1, 2, 3, 4, 5].map((a) => backoffDelay(a, 5_000, 60_000, max))).toEqual([5_000, 10_000, 20_000, 40_000, 60_000, 60_000])
})

test('jitter: la espera queda en [tope/2, tope]', () => {
  expect(backoffDelay(0, 5_000, 60_000, () => 0)).toBe(2_500)
  expect(backoffDelay(2, 5_000, 60_000, () => 0.5)).toBe(15_000)
  expect(backoffDelay(9, 5_000, 60_000, () => 0)).toBe(30_000)
  for (let i = 0; i < 200; i++) {
    const d = backoffDelay(3, 2_000, 60_000)
    expect(d).toBeGreaterThanOrEqual(8_000)
    expect(d).toBeLessThanOrEqual(16_000)
  }
})

test('entradas raras no rompen el cálculo', () => {
  expect(backoffDelay(-3, 1_000, 10_000, () => 1)).toBe(1_000)
  expect(backoffDelay(Number.NaN, 1_000, 10_000, () => 1)).toBe(1_000)
  expect(backoffDelay(1e9, 1_000, 10_000, () => 1)).toBe(10_000)
  expect(backoffDelay(1, 1_000, 10_000, () => 7)).toBe(2_000)
})
