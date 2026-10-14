import { describe, expect, test } from 'vitest'
import { parseSettings } from '@/lib/tenant-settings'

describe('parseSettings', () => {
  test('aplica defaults del spec §3.2', () => {
    expect(parseSettings({})).toMatchObject({
      show_verified_badge: true,
      phone_format: 'north',
      after_reserve: 'whatsapp',
      unpaid_label: 'NO PAGADO',
      replace_taken_numbers: true,
      roulette_public: false,
      proof_upload_enabled: true,
      reservation_date_timezone: null,
    })
  })
  test('rechaza valores inválidos', () => {
    expect(() => parseSettings({ after_reserve: 'email' })).toThrow()
  })
})
