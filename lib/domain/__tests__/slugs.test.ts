import { slugCandidates } from '../slugs'

test('slugCandidates', () => {
  expect(slugCandidates('S245-lista')).toEqual([
    { code: 'S245', page: 'lista', source: null },
  ])
  expect(slugCandidates('St245-lista')).toEqual([
    { code: 'St245', page: 'lista', source: null },
    { code: 'S245', page: 'lista', source: 't' },
  ])
  expect(slugCandidates('Ss245-lista')[1]).toEqual({ code: 'S245', page: 'lista', source: null })
  expect(slugCandidates('rifa-1-lista')[0]).toEqual({ code: 'rifa-1', page: 'lista', source: null })
  expect(slugCandidates('s245-LISTA')[0]).toEqual({ code: 's245', page: 'lista', source: null })
  expect(slugCandidates('S245-verificador')).toEqual([{ code: 'S245', page: 'verificador', source: null }])
  expect(slugCandidates('S245-otra')).toEqual([])
  expect(slugCandidates('S245-gracias')).toEqual([]) // retirada (spec §13)
  expect(slugCandidates('pagos')).toEqual([])
})
