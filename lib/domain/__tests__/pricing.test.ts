import { parseMoney, priceFor } from '../pricing'

const S245 = [[1,59],[2,118],[3,177],[4,236],[5,295],[6,354],[7,413],[8,472],[9,531],[10,590],[15,885],[20,1180],[25,1475],[30,1770],[40,2360],[50,2950],[100,5900]].map(([qty,total])=>({qty,total}))
test('S245', () => {
  expect(priceFor(S245, 1).total).toBe(59)
  expect(priceFor(S245, 17).total).toBe(1003)
  expect(priceFor(S245, 100).total).toBe(5900)
  expect(priceFor(S245, 37)).toEqual({ qty: 37, total: 2183, unitPrice: 59 })
})
test('aplica descuentos de mayor a menor', () => {
  const p = [{qty:1,total:50},{qty:3,total:120},{qty:10,total:350}]
  expect(priceFor(p, 14).total).toBe(520)
  expect(priceFor(p, 2).total).toBe(100)
})
test('sin paquete de 1 usa unitario del paquete más chico', () => {
  expect(priceFor([{qty:5,total:200}], 7).total).toBe(280)
})
test('qty repetida conserva el menor total', () => {
  expect(priceFor([{qty:1,total:60},{qty:1,total:50}], 2).total).toBe(100)
})
test('qty inválida', () => {
  expect(priceFor(S245, 0)).toEqual({ qty: 0, total: 0, unitPrice: 0 })
})
test('parseMoney', () => {
  expect(parseMoney('$1,180')).toBe(1180)
  expect(parseMoney('2 x $39.50')).toBe(39.5)
  expect(parseMoney('gratis')).toBeNull()
})
