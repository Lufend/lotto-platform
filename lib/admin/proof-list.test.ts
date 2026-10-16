import { describe, expect, it } from 'vitest'
import { parseProofParams, proofFileKind, proofQuery } from './proof-list'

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
