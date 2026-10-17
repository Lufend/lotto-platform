import { expect, test } from 'vitest'
import { RECOVERY_LIMITS, recoveryEmailSchema, recoveryLimitKeys } from './recovery'

test('llaves del límite: sin correo ni IP en claro, estables y normalizadas', () => {
  const k = recoveryLimitKeys('Ana@Ejemplo.MX ', '10.1.2.3', 'secreto')
  expect(k.ip).toMatch(/^recover:ip:[0-9a-f]{32}$/)
  expect(k.email).toMatch(/^recover:email:[0-9a-f]{32}$/)
  expect(JSON.stringify(k)).not.toMatch(/ana|ejemplo|10\.1\.2\.3/i)
  expect(recoveryLimitKeys('ana@ejemplo.mx', '10.1.2.3', 'secreto')).toEqual(k)
  // Otro secreto → otras llaves; sin IP → cubeta común.
  expect(recoveryLimitKeys('ana@ejemplo.mx', '10.1.2.3', 'otro').email).not.toBe(k.email)
  expect(recoveryLimitKeys('x@y.mx', null, 's').ip).toBe(recoveryLimitKeys('z@y.mx', ' ', 's').ip)
})

test('correo: normaliza y valida', () => {
  expect(recoveryEmailSchema.parse(' Ana@Ejemplo.MX ')).toBe('ana@ejemplo.mx')
  expect(recoveryEmailSchema.safeParse('no-es-correo').success).toBe(false)
  expect(recoveryEmailSchema.safeParse(`${'a'.repeat(250)}@x.mx`).success).toBe(false)
  expect(RECOVERY_LIMITS.email.max).toBeLessThanOrEqual(RECOVERY_LIMITS.ip.max)
})
