import { expect, test } from 'vitest'
import { errorResponse, rpcErrorCode } from '../errors'

test('rpcErrorCode', () => {
  expect(rpcErrorCode({ message: 'closed' })).toBe('closed')
  expect(rpcErrorCode({ message: ' rate_limited\n' })).toBe('rate_limited')
  expect(rpcErrorCode({ message: 'algo raro' })).toBe('internal')
  expect(rpcErrorCode({ message: 'file_too_large' })).toBe('file_too_large')
  expect(rpcErrorCode(null)).toBe('internal')
  expect(rpcErrorCode({})).toBe('internal')
})

test('errorResponse', async () => {
  const res = errorResponse('rate_limited')
  expect(res.status).toBe(429)
  expect(await res.json()).toEqual({ error: 'rate_limited', message: 'Demasiados intentos, espera un minuto.' })
  expect(errorResponse('closed').status).toBe(409)
  expect(errorResponse('internal').status).toBe(500)
})
