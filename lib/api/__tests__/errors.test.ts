import { expect, test, vi } from 'vitest'
import { errorResponse, logApiError, rpcErrorCode } from '../errors'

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

test('file_too_large: copy de 4 MB y 413', async () => {
  const res = errorResponse('file_too_large')
  expect(res.status).toBe(413)
  expect((await res.json()).message).toBe('El archivo es muy grande (máx 4 MB).')
})

test('logApiError: solo código y mensaje, nunca otros campos', () => {
  const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
  logApiError('reserve', { code: 'XX000', message: 'boom', details: 'tel 8991234567', hint: 'Ana' })
  expect(spy).toHaveBeenCalledWith('[api/reserve]', { code: 'XX000', message: 'boom' })
  logApiError('proofs', new Error('falló'))
  expect(spy).toHaveBeenLastCalledWith('[api/proofs]', { code: undefined, message: 'falló' })
  spy.mockRestore()
})
