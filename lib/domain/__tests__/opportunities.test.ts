import { extraNumbers, formatNumber, type OpportunityType } from '../opportunities'
import cases from './fixtures/opportunities.json'

test.each(cases)('$type $offsets #$number', ({ number, offsets, type, digits, expected }) => {
  expect(extraNumbers(number, offsets, type as OpportunityType, digits)).toEqual(expected)
})
test('mixed en el número más alto no produce NaN', () => {
  expect(extraNumbers(60000, [60000], 'mixed', 5)).toEqual([])
})
test('sin offsets', () => expect(extraNumbers(5, [], 'direct', 5)).toEqual([]))
test('formatNumber', () => {
  expect(formatNumber(123, 5)).toBe('00123')
  expect(formatNumber(119999, 5)).toBe('119999')
})
