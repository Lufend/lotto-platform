import { describe, expect, test } from 'vitest'
import {
  accountSchema,
  inviteRedirectUrl,
  inviteSchema,
  memberStatus,
  moveId,
  reorderSchema,
  sellerOnShift,
  sellerSchema,
} from './config-lists'

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

describe('moveId', () => {
  test('intercambia con el vecino y respeta los extremos', () => {
    expect(moveId(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c'])
    expect(moveId(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'c', 'b'])
    expect(moveId(['a', 'b', 'c'], 0, -1)).toBeNull()
    expect(moveId(['a', 'b', 'c'], 2, 1)).toBeNull()
    expect(moveId([], 0, 1)).toBeNull()
  })
})

describe('reorderSchema', () => {
  test('ids distintos', () => {
    expect(reorderSchema.safeParse([U(1), U(2)]).success).toBe(true)
    expect(reorderSchema.safeParse([U(1), U(1)]).success).toBe(false)
    expect(reorderSchema.safeParse([]).success).toBe(false)
    expect(reorderSchema.safeParse(['x']).success).toBe(false)
  })
})

describe('accountSchema', () => {
  const base = { bank: '', number: '', holder_name: '', clabe: '', account: '', address: '', note: '', active: true }

  test('transferencia: CLABE de 18 dígitos obligatoria; vacíos → null; campos ajenos al tipo → null', () => {
    const r = accountSchema.safeParse({ ...base, type: 'transfer', bank: ' BBVA ', clabe: '0123 4567 8901 2345 67', number: '4111' })
    expect(r.success).toBe(true)
    expect(r.data).toMatchObject({ type: 'transfer', bank: 'BBVA', clabe: '012345678901234567', number: null, address: null, note: null })
    expect(accountSchema.safeParse({ ...base, type: 'transfer', clabe: '123' }).error?.issues[0].path).toEqual(['clabe'])
    expect(accountSchema.safeParse({ ...base, type: 'transfer' }).error?.issues[0].path).toEqual(['clabe'])
  })

  test('tarjeta y OXXO exigen número; Estados Unidos exige cuenta', () => {
    expect(accountSchema.safeParse({ ...base, type: 'card' }).error?.issues[0].path).toEqual(['number'])
    expect(accountSchema.safeParse({ ...base, type: 'oxxo', number: '4152 3131' }).success).toBe(true)
    expect(accountSchema.safeParse({ ...base, type: 'usa' }).error?.issues[0].path).toEqual(['account'])
    const usa = accountSchema.safeParse({ ...base, type: 'usa', account: '9988', address: '1 Main St', clabe: '012345678901234567' })
    expect(usa.data).toMatchObject({ account: '9988', address: '1 Main St', clabe: null })
  })

  test('rechaza tipo desconocido y claves extra', () => {
    expect(accountSchema.safeParse({ ...base, type: 'paypal', number: '1' }).success).toBe(false)
    expect(accountSchema.safeParse({ ...base, type: 'card', number: '1', tenant_id: U(1) }).success).toBe(false)
  })
})

describe('sellerSchema', () => {
  test('normaliza teléfono y recorta nombre', () => {
    const r = sellerSchema.safeParse({ name: '  Ana ', phone: '+52 1 899 000 0001', in_rotation: true })
    expect(r.data).toEqual({ name: 'Ana', phone: '8990000001', in_rotation: true })
    expect(sellerSchema.safeParse({ name: ' ', phone: '8990000001', in_rotation: true }).success).toBe(false)
    expect(sellerSchema.safeParse({ name: 'Ana', phone: '12345', in_rotation: true }).error?.issues[0].path).toEqual(['phone'])
  })
})

describe('sellerOnShift', () => {
  const sellers = [
    { id: U(3), in_rotation: true, sort_order: 2 },
    { id: U(1), in_rotation: false, sort_order: 1 },
    { id: U(2), in_rotation: true, sort_order: 2 },
    { id: U(4), in_rotation: true, sort_order: 1 },
  ]
  test('solo en rotación, orden sort_order + id, minuto UTC módulo n (como pick_seller)', () => {
    // Rotación: U4 (1), U2 (2, id menor), U3 (2).
    expect(sellerOnShift(sellers, new Date('2026-10-15T10:00:00Z'))?.id).toBe(U(4))
    expect(sellerOnShift(sellers, new Date('2026-10-15T10:01:00Z'))?.id).toBe(U(2))
    expect(sellerOnShift(sellers, new Date('2026-10-15T10:05:00Z'))?.id).toBe(U(3))
    expect(sellerOnShift(sellers.filter((s) => !s.in_rotation), new Date())).toBeNull()
  })
})

describe('inviteSchema', () => {
  test('vendedor exige seller_id; admin lo descarta; correo en minúsculas', () => {
    expect(inviteSchema.safeParse({ email: 'A@B.mx', role: 'seller', seller_id: '' }).error?.issues[0].path).toEqual(['seller_id'])
    expect(inviteSchema.safeParse({ email: ' A@B.mx ', role: 'admin', seller_id: U(1) }).data).toEqual({
      email: 'a@b.mx',
      role: 'admin',
      seller_id: null,
    })
    expect(inviteSchema.safeParse({ email: 'x', role: 'admin', seller_id: null }).success).toBe(false)
    expect(inviteSchema.safeParse({ email: 'a@b.mx', role: 'superadmin', seller_id: null }).success).toBe(false)
  })
})

describe('memberStatus', () => {
  test('invitado hasta confirmar o entrar', () => {
    expect(memberStatus({ email_confirmed_at: null, last_sign_in_at: null })).toBe('invited')
    expect(memberStatus({})).toBe('invited')
    expect(memberStatus({ email_confirmed_at: '2026-10-15T00:00:00Z' })).toBe('active')
    expect(memberStatus({ last_sign_in_at: '2026-10-15T00:00:00Z' })).toBe('active')
  })
})

describe('inviteRedirectUrl', () => {
  test('http para *.localhost, https para el resto; rechaza hosts raros', () => {
    expect(inviteRedirectUrl('demo.localhost:3000')).toBe('http://demo.localhost:3000/admin/aceptar')
    expect(inviteRedirectUrl('localhost:3000')).toBe('http://localhost:3000/admin/aceptar')
    expect(inviteRedirectUrl('Rifas.Example.com')).toBe('https://rifas.example.com/admin/aceptar')
    expect(inviteRedirectUrl('evil.com/x')).toBeNull()
    expect(inviteRedirectUrl('a.com@b.com')).toBeNull()
    expect(inviteRedirectUrl('')).toBeNull()
  })
})
