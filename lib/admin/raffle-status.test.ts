import { expect, test } from 'vitest'
import { raffleStatus } from './raffle-status'

const now = new Date('2026-10-15T12:00:00Z')
const r = { is_active: true, is_ready_for_sale: true, date_mode: 'DATE' as const, draw_date: '2026-12-01T00:00:00Z' }

test('raffleStatus', () => {
  expect(raffleStatus(r, now)).toBe('Activa')
  expect(raffleStatus({ ...r, is_ready_for_sale: false }, now)).toBe('Oculta')
  expect(raffleStatus({ ...r, is_ready_for_sale: false, is_active: false }, now)).toBe('Oculta')
  expect(raffleStatus({ ...r, is_active: false }, now)).toBe('Cerrada')
  expect(raffleStatus({ ...r, draw_date: '2026-10-01T00:00:00Z' }, now)).toBe('Cerrada')
  expect(raffleStatus({ ...r, draw_date: '2026-10-01T00:00:00Z', date_mode: 'SOLD_OUT' }, now)).toBe('Activa')
  expect(raffleStatus({ ...r, draw_date: null }, now)).toBe('Activa')
})
