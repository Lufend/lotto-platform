import { describe, expect, it, test } from 'vitest'
import { isInternalPath, latestProofNotice, newIdempotencyKey, payDeadlineText, unpaidExpiryText, unpaidFor, unpaidText } from '../reserve-ui'

const UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe('unpaidText', () => {
  it('singular y plural', () => {
    expect(unpaidText(1)).toBe('Tienes 1 boleto apartado sin pagar')
    expect(unpaidText(2)).toBe('Tienes 2 boletos apartados sin pagar')
  })
})

describe('unpaidFor', () => {
  it('filtra por código de rifa', () => {
    const unpaid = [
      { raffle_code: 'D001', number: 1, sign: 0 },
      { raffle_code: 'D002', number: 2, sign: 0 },
      { raffle_code: 'D001', number: 3, sign: 0 },
    ]
    expect(unpaidFor({ unpaid }, 'D001').map((u) => u.number)).toEqual([1, 3])
    expect(unpaidFor(null, 'D001')).toEqual([])
  })
})

describe('isInternalPath', () => {
  it('acepta solo rutas internas', () => {
    expect(isInternalPath('/D001-gracias?folio=1')).toBe(true)
    expect(isInternalPath('//evil.mx')).toBe(false)
    expect(isInternalPath('/\\evil.mx')).toBe(false)
    expect(isInternalPath('javascript:alert(1)')).toBe(false)
  })
})

describe('newIdempotencyKey', () => {
  it('usa randomUUID si existe', () => {
    expect(newIdempotencyKey({ randomUUID: () => 'x', getRandomValues: (a: Uint8Array) => a } as never)).toBe('x')
  })
  it('sin randomUUID genera un UUID v4 válido', () => {
    const c = { getRandomValues: <T extends ArrayBufferView | null>(a: T) => crypto.getRandomValues(a as never) as T }
    const k = newIdempotencyKey(c)
    expect(k).toMatch(UUID4)
    expect(newIdempotencyKey(c)).not.toBe(k)
  })
})

describe('payDeadlineText', () => {
  it('horas, minutos o sin plazo', () => {
    expect(payDeadlineText(60)).toBe('Tienes 1 hora para subir tu comprobante.')
    expect(payDeadlineText(1440)).toBe('Tienes 24 horas para subir tu comprobante.')
    expect(payDeadlineText(45)).toBe('Tienes 45 minutos para subir tu comprobante.')
    expect(payDeadlineText(1)).toBe('Tienes 1 minuto para subir tu comprobante.')
    expect(payDeadlineText(90)).toBe('Tienes 1 hora y 30 minutos para subir tu comprobante.')
    expect(payDeadlineText(null)).toBeNull()
    expect(payDeadlineText(0)).toBeNull()
  })
})

describe('latestProofNotice', () => {
  const at = (m: number) => new Date(Date.UTC(2026, 9, 15, 12, m)).toISOString()
  it('usa el comprobante más reciente', () => {
    expect(latestProofNotice([])).toBeNull()
    expect(latestProofNotice(undefined)).toBeNull()
    expect(
      latestProofNotice([
        { status: 'pending', reject_reason: null, created_at: at(1) },
        { status: 'rejected', reject_reason: 'Ilegible', created_at: at(5) },
      ]),
    ).toEqual({ kind: 'rejected', reason: 'Ilegible' })
    expect(
      latestProofNotice([
        { status: 'rejected', reject_reason: 'Ilegible', created_at: at(1) },
        { status: 'pending', reject_reason: null, created_at: at(5) },
      ]),
    ).toEqual({ kind: 'pending' })
    expect(latestProofNotice([{ status: 'approved', reject_reason: null, created_at: at(1) }])).toBeNull()
    expect(latestProofNotice([{ status: 'rejected', reject_reason: null, created_at: at(1) }])).toEqual({ kind: 'rejected', reason: '' })
    // Un solo punto final se quita (el aviso agrega ". Sube uno nuevo…").
    expect(latestProofNotice([{ status: 'rejected', reject_reason: ' No se lee. ', created_at: at(1) }])).toEqual({ kind: 'rejected', reason: 'No se lee' })
    expect(latestProofNotice([{ status: 'rejected', reject_reason: 'Espera...', created_at: at(1) }])).toEqual({ kind: 'rejected', reason: 'Espera..' })
  })
})

describe('unpaidExpiryText (avisos del panel al apartar/importar)', () => {
  test('con plazo: horas y minutos de reservation_minutes', () => {
    expect(unpaidExpiryText(1440)).toBe('Los boletos sin pagar se liberan en 24 horas si no se sube comprobante.')
    expect(unpaidExpiryText(90)).toBe('Los boletos sin pagar se liberan en 1 hora y 30 minutos si no se sube comprobante.')
  })
  test('sin plazo → no vencen', () => {
    expect(unpaidExpiryText(null)).toBe('Los boletos sin pagar no vencen (esta rifa no tiene plazo de pago).')
    expect(unpaidExpiryText(0)).toBe(unpaidExpiryText(null))
  })
})
