import { describe, expect, test, vi } from 'vitest'
import { failRpc, parseSign } from '@/lib/api/read-common'
import type { PublicRaffle } from '@/lib/public-data'

const raffle = (is_sign: boolean) => ({ is_sign }) as PublicRaffle
const url = (q: string) => new URL('http://x.test/api' + q)

describe('parseSign', () => {
  test('rifa sin firma', () => {
    expect(parseSign(url(''), raffle(false))).toBe(0)
    expect(parseSign(url('?sign=0'), raffle(false))).toBe(0)
    expect(parseSign(url('?sign=3'), raffle(false))).toBeNull()
  })
  test('rifa con firma', () => {
    expect(parseSign(url(''), raffle(true))).toBeNull()
    expect(parseSign(url('?sign=0'), raffle(true))).toBeNull()
    expect(parseSign(url('?sign=1'), raffle(true))).toBe(1)
    expect(parseSign(url('?sign=12'), raffle(true))).toBe(12)
    expect(parseSign(url('?sign=13'), raffle(true))).toBeNull()
    expect(parseSign(url('?sign=x'), raffle(true))).toBeNull()
  })
})

describe('failRpc', () => {
  test('código conocido → su status, sin log; desconocido → 500 con log [api/<nombre>]', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const known = failRpc('tickets', { code: 'P0001', message: 'rate_limited' })
    expect(known.status).toBe(429)
    expect(spy).not.toHaveBeenCalled()
    const unknown = failRpc('tickets', { code: '57014', message: 'canceling statement' })
    expect(unknown.status).toBe(500)
    expect(unknown.headers.get('cache-control')).toBe('no-store')
    expect(spy).toHaveBeenCalledWith('[api/tickets]', { code: '57014', message: 'canceling statement' })
    spy.mockRestore()
  })
})
