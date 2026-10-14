import { addMany, formatMoney, maxSelectable, priceLine, summary, toggle, type SelectionRaffle } from '../selection'

const S245 = [[1,59],[2,118],[3,177],[4,236],[5,295],[6,354],[7,413],[8,472],[9,531],[10,590],[15,885],[20,1180],[25,1475],[30,1770],[40,2360],[50,2950],[100,5900]].map(([qty,total])=>({qty,total}))

const raffle: SelectionRaffle = {
  is_free: false, max_per_reservation: 100, opportunity_type: 'direct', opportunity_offsets: [], digits: 5,
}

test('toggle agrega y quita', () => {
  expect(toggle([], 5, 10)).toEqual([5])
  expect(toggle([5, 7], 5, 10)).toEqual([7])
  expect(toggle([5], 7, 10)).toEqual([5, 7])
})

test('toggle respeta max (sin cambios al llegar al tope)', () => {
  expect(toggle([1, 2, 3], 4, 3)).toEqual([1, 2, 3])
  expect(toggle([1, 2, 3], 2, 3)).toEqual([1, 3])
})

test('toggle con max 1 reemplaza la selección', () => {
  expect(toggle([1], 4, 1)).toEqual([4])
})

test('toggle no muta la selección original', () => {
  const sel = [1]
  toggle(sel, 2, 10)
  expect(sel).toEqual([1])
})

test('addMany respeta max y no duplica', () => {
  expect(addMany([], [1, 2, 3, 4, 5], 3)).toEqual([1, 2, 3])
  expect(addMany([2], [1, 2, 3, 4], 3)).toEqual([2, 1, 3])
  expect(addMany([1, 2, 3], [4], 3)).toEqual([1, 2, 3])
  expect(addMany([], [7, 7, 8], 10)).toEqual([7, 8])
})

test('summary con paquetes S245 y 17 boletos → 1003', () => {
  const sel = Array.from({ length: 17 }, (_, i) => i + 1)
  const s = summary(sel, S245, raffle)
  expect(s.count).toBe(17)
  expect(s.total).toBe(1003)
  expect(s.unitPrice).toBe(59)
  expect(s.extras).toEqual({})
})

test('summary vacío', () => {
  expect(summary([], S245, raffle)).toEqual({ count: 0, total: 0, unitPrice: 0, extras: {} })
})

test('rifa gratis → total 0 y max 1', () => {
  const free = { ...raffle, is_free: true }
  expect(maxSelectable(free)).toBe(1)
  expect(summary([3], S245, free)).toEqual({ count: 1, total: 0, unitPrice: 0, extras: {} })
})

test('max = max_per_reservation si no es gratis', () => {
  expect(maxSelectable({ ...raffle, max_per_reservation: 50 })).toBe(50)
})

test('summary calcula oportunidades con offsets', () => {
  const r = { ...raffle, opportunity_offsets: [20000, 40000] }
  expect(summary([1, 2], S245, r).extras).toEqual({ 1: [20001, 40001], 2: [20002, 40002] })
})

test('priceLine: singular, plural, miles y gratis', () => {
  expect(priceLine(1, 59, false)).toBe('1 BOLETO POR $59')
  expect(priceLine(5, 295, false)).toBe('5 BOLETOS POR $295')
  expect(priceLine(17, 1003, false)).toBe('17 BOLETOS POR $1,003')
  expect(priceLine(1, 0, true)).toBe('1 BOLETO GRATIS')
  expect(formatMoney(12.5)).toBe('$12.5')
})
