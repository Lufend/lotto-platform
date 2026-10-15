import { expect, test } from 'vitest'
import { isSupportedTimeZone, utcToZonedLocal, zonedLocalToUtcIso, zoneLabel } from '../dates'

test('zonedLocalToUtcIso: CDMX (UTC-6, sin horario de verano)', () => {
  expect(zonedLocalToUtcIso('2026-12-24T20:00', 'America/Mexico_City')).toBe('2026-12-25T02:00:00.000Z')
  expect(zonedLocalToUtcIso('2026-07-01T09:30', 'America/Mexico_City')).toBe('2026-07-01T15:30:00.000Z')
})

test('zonedLocalToUtcIso: zona con horario de verano (Tijuana); Guadalajara (inválida) cae a CDMX', () => {
  expect(zonedLocalToUtcIso('2026-07-01T12:00', 'America/Tijuana')).toBe('2026-07-01T19:00:00.000Z')
  expect(zonedLocalToUtcIso('2026-01-15T12:00', 'America/Tijuana')).toBe('2026-01-15T20:00:00.000Z')
  expect(zonedLocalToUtcIso('2026-01-15T12:00', 'America/Guadalajara')).toBe('2026-01-15T18:00:00.000Z')
})

test('zonedLocalToUtcIso: vacío o inválido → null; zona inválida cae a CDMX', () => {
  expect(zonedLocalToUtcIso('', 'America/Mexico_City')).toBeNull()
  expect(zonedLocalToUtcIso('2026-02-30T10:00', 'America/Mexico_City')).toBeNull()
  expect(zonedLocalToUtcIso('2026-13-01T10:00', 'America/Mexico_City')).toBeNull()
  expect(zonedLocalToUtcIso('mañana', 'America/Mexico_City')).toBeNull()
  expect(zonedLocalToUtcIso('2026-01-15T12:00', 'Mars/Base')).toBe('2026-01-15T18:00:00.000Z')
})

test('utcToZonedLocal: ida y vuelta', () => {
  expect(utcToZonedLocal('2026-12-25T02:00:00.000Z', 'America/Mexico_City')).toBe('2026-12-24T20:00')
  expect(utcToZonedLocal('2026-07-01T19:00:00+00:00', 'America/Tijuana')).toBe('2026-07-01T12:00')
  expect(utcToZonedLocal(null, 'America/Mexico_City')).toBe('')
  expect(utcToZonedLocal('x', 'America/Mexico_City')).toBe('')
  for (const local of ['2026-03-08T01:30', '2026-11-01T00:59', '2027-02-28T23:59']) {
    const iso = zonedLocalToUtcIso(local, 'America/Tijuana')!
    expect(utcToZonedLocal(iso, 'America/Tijuana')).toBe(local)
  }
})

test('zoneLabel', () => {
  expect(zoneLabel('America/Mexico_City')).toBe('hora CDMX')
  expect(zoneLabel('America/Tijuana')).toBe('hora Baja California')
  expect(zoneLabel('Europe/Madrid')).toBe('Europe/Madrid')
  expect(zoneLabel('America/Guadalajara')).toBe('America/Mexico_City')
})

test('Object.hasOwn: claves del prototipo no son zonas ni etiquetas', () => {
  for (const k of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    expect(isSupportedTimeZone(k)).toBe(false)
    expect(zoneLabel(k)).toBe('America/Mexico_City')
    expect(zonedLocalToUtcIso('2026-01-15T12:00', k)).toBe('2026-01-15T18:00:00.000Z')
  }
  expect(isSupportedTimeZone('America/Guadalajara')).toBe(false)
  expect(isSupportedTimeZone('')).toBe(false)
})
