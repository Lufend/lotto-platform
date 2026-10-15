import { expect, test } from 'vitest'
import { signName, SIGNS } from '../signs'
import { MX_STATES } from '../states'
import { formatReservedAt } from '../dates'
import { buildReservationMessage, pricesText, type ReserveResult } from '../reservation-message'

const result: ReserveResult = {
  reservation_id: 'r1', folio: 'JUAN123', ok: [1], replaced: [], rejected: [], extra_numbers: { '1': [60001] },
  total: 59, currency: 'MXN', seller_phone: '8990000001', previous_unpaid: [],
}
const base = {
  template: undefined, raffleName: 'SCM', digits: 5, showFolio: true, result, fullName: 'JUAN', phone: '8991234567',
  sign: null, packages: [{ qty: 1, total: 59 }], paymentsUrl: 'https://x/pagos', extraMessage: '', reservedAtLabel: null,
}

test('signs and states', () => {
  expect(SIGNS).toHaveLength(12)
  expect(signName(1)).toBe('Aries'); expect(signName(12)).toBe('Piscis')
  expect(signName(0)).toBeNull(); expect(signName(null)).toBeNull()
  expect(MX_STATES).toHaveLength(33)
  expect(MX_STATES).toContain('NUEVO LEON')
  expect(MX_STATES[32]).toBe('ESTADOS UNIDOS')
})

test('formatReservedAt', () => {
  const d = new Date('2026-10-17T02:30:00Z')
  expect(formatReservedAt(d, 'America/Monterrey')).toBe('16 de oct de 2026, 8:30 pm (hora Nuevo León)')
  expect(formatReservedAt(d, 'America/Mexico_City')).toBe('16 de oct de 2026, 8:30 pm (hora CDMX)')
  expect(formatReservedAt(new Date('2026-10-17T14:05:00Z'), 'America/Mexico_City')).toBe('17 de oct de 2026, 8:05 am (hora CDMX)')
  expect(formatReservedAt(new Date('2026-10-17T06:00:00Z'), 'America/Mexico_City')).toBe('17 de oct de 2026, 12:00 am (hora CDMX)')
  expect(formatReservedAt(d, 'America/Tijuana')).toBe('16 de oct de 2026, 7:30 pm (hora Baja California)')
})

test('formatReservedAt: America/Guadalajara (no es zona IANA) o claves del prototipo → CDMX sin etiqueta', () => {
  const d = new Date('2026-10-17T02:30:00Z')
  expect(formatReservedAt(d, 'America/Guadalajara')).toBe('16 de oct de 2026, 8:30 pm')
  expect(formatReservedAt(d, 'constructor')).toBe('16 de oct de 2026, 8:30 pm')
  expect(formatReservedAt(d, 'toString')).toBe('16 de oct de 2026, 8:30 pm')
})

test('formatReservedAt: zona inválida → CDMX sin etiqueta, sin lanzar', () => {
  const d = new Date('2026-10-17T02:30:00Z')
  expect(() => formatReservedAt(d, 'Invalid/Zone')).not.toThrow()
  expect(formatReservedAt(d, 'Invalid/Zone')).toBe('16 de oct de 2026, 8:30 pm')
  expect(formatReservedAt(d, '')).toBe('16 de oct de 2026, 8:30 pm')
})

test('pricesText', () => {
  expect(pricesText([{ qty: 1, total: 59 }, { qty: 10, total: 590 }])).toBe('1 BOLETO POR $59\n10 BOLETOS POR $590')
})

test('default template message', () => {
  const m = buildReservationMessage({ ...base, reservedAtLabel: '16 de oct de 2026, 8:30 pm' })
  expect(m).toContain('Hola, aparté boletos de SCM!!')
  expect(m).toContain('*Folio:* JUAN123')
  expect(m).toContain('*1 BOLETO APARTADO:*\n*00001* (60001)')
  expect(m).toContain('1 BOLETO POR $59')
  expect(m).toContain('Para pagar: https://x/pagos\n\n16 de oct de 2026, 8:30 pm')
})

test('replacements, no folio, sign', () => {
  const m = buildReservationMessage({
    ...base, showFolio: false, sign: 3,
    result: { ...result, ok: [1], replaced: [{ original: 2, replacement: 9 }], extra_numbers: {}, rejected: [5], previous_unpaid: [{ number: 7 }] },
  })
  expect(m).not.toContain('*Folio:*')
  expect(m).toContain('SIGNO: *GÉMINIS*')
  expect(m).toContain('*2 BOLETOS APARTADOS:*')
  expect(m).toContain('⚠️Boleto *00002* (Apartado por alguien más) reemplazado por *00009*')
  expect(m.match(/\*00009\*/g)).toHaveLength(1)
  expect(m).toContain('*00005*')
  expect(m).toContain('*00007*')
})
