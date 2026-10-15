import { describe, expect, it } from 'vitest'
import { isInternalPath, isWhatsAppUrl, newIdempotencyKey, unpaidFor, unpaidText } from '../reserve-ui'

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

describe('isWhatsAppUrl / isInternalPath', () => {
  it('acepta solo api.whatsapp.com por https', () => {
    expect(isWhatsAppUrl('https://api.whatsapp.com/send?phone=5218990000001&text=x')).toBe(true)
    expect(isWhatsAppUrl('http://api.whatsapp.com/send')).toBe(false)
    expect(isWhatsAppUrl('https://api.whatsapp.com.evil.mx/send')).toBe(false)
    expect(isWhatsAppUrl('javascript:alert(1)')).toBe(false)
  })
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
