import { expect, test } from 'vitest'
import { magicMatches } from '../files/magic'

const bytes = (...b: number[]) => new Uint8Array([...b, ...new Array(16).fill(0)])

test('magicMatches: firmas por tipo', () => {
  expect(magicMatches('image/jpeg', bytes(0xff, 0xd8, 0xff, 0xe0))).toBe(true)
  expect(magicMatches('image/png', bytes(0x89, 0x50, 0x4e, 0x47))).toBe(true)
  const webp = bytes(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50)
  expect(magicMatches('image/webp', webp)).toBe(true)
  expect(magicMatches('application/pdf', bytes(0x25, 0x50, 0x44, 0x46))).toBe(true)
})

test('magicMatches: tipo renombrado o desconocido → false', () => {
  expect(magicMatches('image/png', bytes(0xff, 0xd8, 0xff))).toBe(false)
  expect(magicMatches('image/webp', bytes(0x52, 0x49, 0x46, 0x46))).toBe(false)
  expect(magicMatches('image/gif', bytes(0x47, 0x49, 0x46))).toBe(false)
  expect(magicMatches('image/jpeg', new Uint8Array())).toBe(false)
})
