import { availableInto, bitmapFromBase64, countTaken, encodeBitmap, isTaken } from '../bitmap'

test('bitmap', () => {
  const b = encodeBitmap([1, 8, 9, 60000], 1, 60000)
  expect(b.length).toBe(7500)
  expect(b[0]).toBe(0b10000001) // números 1 y 8
  expect(b[1]).toBe(0b00000001) // número 9
  expect(isTaken(b, 60000, 1)).toBe(true); expect(isTaken(b, 2, 1)).toBe(false)
  expect(countTaken(b)).toBe(4)
  const z = encodeBitmap([0], 0, 10); expect(isTaken(z, 0, 0)).toBe(true)
  expect(isTaken(b, 60001, 1)).toBe(false) // fuera de rango
})
test('bitmapFromBase64', () => {
  expect(Array.from(bitmapFromBase64('gQE='))).toEqual([0x81, 0x01])
})
test('availableInto reutiliza el buffer', () => {
  const buf = new Int32Array(10)
  const a = availableInto(encodeBitmap([1, 3, 10], 1, 10), 10, 1, buf)
  expect(Array.from(a)).toEqual([2, 4, 5, 6, 7, 8, 9])
  expect(a.buffer).toBe(buf.buffer)
  const b = availableInto(encodeBitmap([2], 1, 10), 10, 1, buf)
  expect(Array.from(b)).toEqual([1, 3, 4, 5, 6, 7, 8, 9, 10])
  expect(b.buffer).toBe(buf.buffer)
  expect(() => availableInto(new Uint8Array(2), 11, 1, buf)).toThrow(RangeError)
})
