import { expect, test } from 'vitest'
import { signName, SIGNS } from '../signs'
import { MX_STATES } from '../states'
import { formatReservedAt } from '../dates'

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
