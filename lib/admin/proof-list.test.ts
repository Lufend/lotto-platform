import { describe, expect, it, test } from 'vitest'
import { parseProofParams, proofFileKind, proofQuery, siblingPending } from './proof-list'

describe('parseProofParams', () => {
  it('por defecto pendientes, página 1', () => expect(parseProofParams({})).toEqual({ status: 'pending', page: 1 }))
  it('lee estado y página', () => expect(parseProofParams({ estado: 'rejected', page: '3' })).toEqual({ status: 'rejected', page: 3 }))
  it('acepta la pestaña de cerrados', () => expect(parseProofParams({ estado: 'closed' })).toEqual({ status: 'closed', page: 1 }))
  it('descarta valores inválidos', () =>
    expect(parseProofParams(new URLSearchParams('estado=x&page=-2'))).toEqual({ status: 'pending', page: 1 }))
})

describe('proofQuery / proofFileKind', () => {
  it('omite page 1', () => {
    expect(proofQuery('approved')).toBe('?estado=approved')
    expect(proofQuery('pending', 2)).toBe('?estado=pending&page=2')
  })
  it('PDF por extensión', () => {
    expect(proofFileKind('t/r/p/a.PDF')).toBe('pdf')
    expect(proofFileKind('t/r/p/a.jpg')).toBe('image')
  })
})

test('siblingPending: otros pendientes del mismo contacto y rifa, y si alguno es más reciente', () => {
  const row = (id: string, contact_id: string, raffle_id: string, created_at: string) => ({ id, contact_id, raffle_id, created_at })
  const pending = [
    row('a', 'c1', 'r1', '2026-10-17T10:00:00Z'),
    row('b', 'c1', 'r1', '2026-10-17T11:00:00Z'),
    row('c', 'c1', 'r2', '2026-10-17T12:00:00Z'),
    row('d', 'c2', 'r1', '2026-10-17T12:00:00Z'),
  ]
  const p = (id: string, createdAt: string) => ({ id, contactId: 'c1', raffleId: 'r1', createdAt })
  expect(siblingPending(p('a', '2026-10-17T10:00:00Z'), pending)).toEqual({ otherPending: 1, newerPending: true })
  expect(siblingPending(p('b', '2026-10-17T11:00:00Z'), pending)).toEqual({ otherPending: 1, newerPending: false })
  expect(siblingPending({ id: 'd', contactId: 'c2', raffleId: 'r1', createdAt: '2026-10-17T12:00:00Z' }, pending)).toEqual({
    otherPending: 0,
    newerPending: false,
  })
})
