import { describe, expect, test } from 'vitest'
import { INVITE_COOKIE, inviteCookieOptions, parseAcceptLink } from './accept'

describe('parseAcceptLink', () => {
  const p = (q: string) => parseAcceptLink(new URLSearchParams(q))
  test('token_hash + invite/recovery', () => {
    expect(p('token_hash=abc&type=invite')).toEqual({ tokenHash: 'abc', type: 'invite' })
    expect(p('token_hash=abc&type=recovery')).toEqual({ tokenHash: 'abc', type: 'recovery' })
  })
  test('otros tipos, PKCE (?code), sin token o token enorme → null', () => {
    expect(p('token_hash=abc&type=magiclink')).toBeNull()
    expect(p('token_hash=abc&type=signup')).toBeNull()
    expect(p('token_hash=abc&type=email_change')).toBeNull()
    expect(p('code=abc')).toBeNull()
    expect(p('type=invite')).toBeNull()
    expect(p('access_token=x&refresh_token=y')).toBeNull()
    expect(p(`token_hash=${'a'.repeat(513)}&type=invite`)).toBeNull()
  })
})

test('cookie invite_verified: httpOnly, 15 min, solo /admin (o /super)', () => {
  expect(INVITE_COOKIE).toBe('invite_verified')
  expect(inviteCookieOptions(true)).toEqual({ httpOnly: true, sameSite: 'lax', secure: true, path: '/admin', maxAge: 900 })
  expect(inviteCookieOptions(false, '/super')).toEqual({ httpOnly: true, sameSite: 'lax', secure: false, path: '/super', maxAge: 900 })
})
