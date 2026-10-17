import { describe, expect, test } from 'vitest'
import { clientIp, clientIpFromHeaders, tenantIdFrom } from '@/lib/request'

const r = (h: Record<string, string>) => new Request('http://x/', { headers: h })

describe('request utils', () => {
  test('clientIp', () => {
    expect(clientIp(r({ 'x-forwarded-for': '1.2.3.4, 10.0.0.1' }))).toBe('1.2.3.4')
    expect(clientIp(r({ 'x-real-ip': '5.6.7.8' }))).toBe('5.6.7.8')
    expect(clientIp(r({}))).toBeNull()
    expect(clientIpFromHeaders(new Headers({ 'x-forwarded-for': ' 9.9.9.9 ,1.1.1.1' }))).toBe('9.9.9.9')
  })
  test('tenantIdFrom', () => {
    expect(tenantIdFrom(r({ 'x-tenant-id': 'abc' }))).toBe('abc')
    expect(tenantIdFrom(r({}))).toBeNull()
  })
})
