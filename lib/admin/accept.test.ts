import { describe, expect, test } from 'vitest'
import { INVITE_COOKIE, inviteCookieOptions, isFreshLinkAuth } from './accept'

describe('isFreshLinkAuth (flujo implícito del enlace de invitación)', () => {
  const now = 1_800_000_000
  test('enlace de invitación/recuperación/OTP verificado hace ≤ 15 min', () => {
    expect(isFreshLinkAuth([{ method: 'invite', timestamp: now - 30 }], now)).toBe(true)
    expect(isFreshLinkAuth([{ method: 'otp', timestamp: now - 14 * 60 }], now)).toBe(true)
    expect(isFreshLinkAuth([{ method: 'recovery', timestamp: now }], now)).toBe(true)
  })
  test('viejo, por contraseña/OAuth o sin formato detallado → false', () => {
    expect(isFreshLinkAuth([{ method: 'invite', timestamp: now - 16 * 60 }], now)).toBe(false)
    expect(isFreshLinkAuth([{ method: 'password', timestamp: now }], now)).toBe(false)
    expect(isFreshLinkAuth([{ method: 'oauth', timestamp: now }], now)).toBe(false)
    expect(isFreshLinkAuth(['otp'], now)).toBe(false)
    expect(isFreshLinkAuth(undefined, now)).toBe(false)
    expect(isFreshLinkAuth([{ method: 'invite', timestamp: now + 3600 }], now)).toBe(false)
  })
})

test('cookie invite_verified: httpOnly, 15 min, solo /admin', () => {
  expect(INVITE_COOKIE).toBe('invite_verified')
  expect(inviteCookieOptions(true)).toEqual({ httpOnly: true, sameSite: 'lax', secure: true, path: '/admin', maxAge: 900 })
})
