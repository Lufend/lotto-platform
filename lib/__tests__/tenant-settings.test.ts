import { describe, expect, test } from 'vitest'
import { parseSettings } from '@/lib/tenant-settings'

describe('parseSettings', () => {
  test('aplica defaults del spec §3.2', () => {
    expect(parseSettings({})).toMatchObject({
      show_verified_badge: true,
      phone_format: 'north',
      unpaid_label: 'NO PAGADO',
      replace_taken_numbers: true,
      roulette_public: false,
      proof_upload_enabled: true,
      reservation_date_timezone: null,
    })
  })
  test('rechaza valores inválidos', () => {
    expect(() => parseSettings({ phone_format: 'east' })).toThrow()
  })
  test('claves retiradas (after_reserve, include_previous_unpaid) se descartan al leer', () => {
    const s = parseSettings({ after_reserve: 'whatsapp', include_previous_unpaid: true })
    expect(s).not.toHaveProperty('after_reserve')
    expect(s).not.toHaveProperty('include_previous_unpaid')
  })
  test('reservation_date_timezone inválida → null (no lanza)', () => {
    expect(parseSettings({ reservation_date_timezone: 'Invalid/Zone' }).reservation_date_timezone).toBeNull()
    expect(parseSettings({ reservation_date_timezone: 123 }).reservation_date_timezone).toBeNull()
  })
  test('reservation_date_timezone válida se conserva; Guadalajara o claves del prototipo guardadas → null', () => {
    expect(parseSettings({ reservation_date_timezone: 'America/Monterrey' }).reservation_date_timezone).toBe('America/Monterrey')
    expect(parseSettings({ reservation_date_timezone: 'America/Guadalajara' }).reservation_date_timezone).toBeNull()
    expect(parseSettings({ reservation_date_timezone: 'constructor' }).reservation_date_timezone).toBeNull()
    expect(parseSettings({ reservation_date_timezone: null }).reservation_date_timezone).toBeNull()
  })
})

describe('invalidSettingKeys', () => {
  test('ausentes o desconocidas no cuentan; valores inválidos sí', async () => {
    const { invalidSettingKeys } = await import('@/lib/tenant-settings')
    expect(invalidSettingKeys(null)).toEqual([])
    expect(invalidSettingKeys({})).toEqual([])
    expect(invalidSettingKeys({ show_folio: true, extra: 1 })).toEqual([])
    expect(invalidSettingKeys({ show_folio: 'si', reservation_date_timezone: 'Marte/Base', unpaid_label: 'x'.repeat(61) })).toEqual([
      'show_folio',
      'reservation_date_timezone',
      'unpaid_label',
    ])
    expect(invalidSettingKeys({ reservation_date_timezone: 'constructor' })).toEqual(['reservation_date_timezone'])
    expect(invalidSettingKeys('x')).toHaveLength(13)
  })
})
