import { describe, expect, test } from 'vitest'
import { parseSign } from '@/lib/api/read-common'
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
