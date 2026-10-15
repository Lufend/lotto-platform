import { expect, test } from 'vitest'
import { httpsUrlOrNull, ticketNumberParam, verifierPrefill } from '../url-params'

test('verifierPrefill: números sí, teléfonos y texto no', () => {
  expect(verifierPrefill('123')).toBe('123')
  expect(verifierPrefill(' 00042 ')).toBe('00042')
  expect(verifierPrefill('8991234567')).toBe('')
  expect(verifierPrefill('528991234567')).toBe('')
  expect(verifierPrefill('+52 899 123 4567')).toBe('')
  expect(verifierPrefill('abc')).toBe('')
  expect(verifierPrefill(undefined)).toBe('')
})

test('ticketNumberParam: solo dígitos', () => {
  expect(ticketNumberParam('12')).toBe(12)
  expect(ticketNumberParam('0')).toBe(0)
  expect(ticketNumberParam('12abc')).toBeNull()
  expect(ticketNumberParam('-1')).toBeNull()
  expect(ticketNumberParam('1e3')).toBeNull()
  expect(ticketNumberParam('')).toBeNull()
  expect(ticketNumberParam(undefined)).toBeNull()
  expect(ticketNumberParam('99999999999999999999')).toBeNull()
})

test('httpsUrlOrNull: solo https://', () => {
  expect(httpsUrlOrNull('https://whatsapp.com/channel/x')).toBe('https://whatsapp.com/channel/x')
  expect(httpsUrlOrNull('http://x.test')).toBeNull()
  expect(httpsUrlOrNull('javascript:alert(1)')).toBeNull()
  expect(httpsUrlOrNull(null)).toBeNull()
})
