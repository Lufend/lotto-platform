import { expect, test, vi } from 'vitest'
import { MESSAGES, errorResponse, logApiError, rpcErrorCode, rpcFieldError } from '../errors'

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

test('rpcFieldError: código conocido y campo de DETAIL solo en invalid_input', () => {
  expect(rpcFieldError({ message: 'invalid_input', details: 'code' })).toEqual({ code: 'invalid_input', field: 'code' })
  expect(rpcFieldError({ message: 'invalid_input', details: ' packages ' })).toEqual({ code: 'invalid_input', field: 'packages' })
  expect(rpcFieldError({ message: 'invalid_input', details: '' })).toEqual({ code: 'invalid_input', field: null })
  expect(rpcFieldError({ message: 'invalid_input', details: null })).toEqual({ code: 'invalid_input', field: null })
  expect(rpcFieldError({ message: 'raffle_has_tickets', details: null })).toEqual({ code: 'raffle_has_tickets', field: null })
  expect(rpcFieldError({ message: 'forbidden', details: 'x' })).toEqual({ code: 'forbidden', field: null })
  expect(rpcFieldError({ message: 'duplicate key value', details: 'Key (id)=(…)' })).toEqual({ code: 'internal', field: null })
  expect(rpcFieldError(null)).toEqual({ code: 'internal', field: null })
})

test('mensajes del panel', () => {
  expect(MESSAGES.raffle_has_tickets).toBe('No se puede cambiar: la rifa ya tiene boletos.')
  expect(MESSAGES.forbidden).toBe('No tienes permiso para hacer esto.')
  expect(errorResponse('forbidden').status).toBe(403)
  expect(MESSAGES.ticket_paid).toBe('Hay boletos pagados en la selección; no se pueden liberar.')
  expect(rpcErrorCode({ message: 'ticket_paid' })).toBe('ticket_paid')
  expect(errorResponse('ticket_paid').status).toBe(409)
})

test('tenant_suspended (escrituras del panel de un cliente suspendido)', () => {
  expect(MESSAGES.tenant_suspended).toBe('Este sitio está suspendido')
  expect(rpcErrorCode({ message: 'tenant_suspended' })).toBe('tenant_suspended')
  expect(rpcFieldError({ message: 'tenant_suspended', details: null })).toEqual({ code: 'tenant_suspended', field: null })
  expect(errorResponse('tenant_suspended').status).toBe(403)
})
