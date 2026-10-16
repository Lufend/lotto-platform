import { expect, test, vi } from 'vitest'
import { emptyRaffle, fieldErrors, raffleSchema, type RaffleInput } from '../admin/schemas'

const base = (patch: Partial<RaffleInput> = {}): RaffleInput => ({
  ...emptyRaffle(),
  code: 'E2E01',
  name: 'Rifa',
  title: 'Gran rifa',
  ...patch,
})

function errorsOf(input: unknown) {
  const r = raffleSchema.safeParse(input)
  return r.success ? {} : fieldErrors(r.error)
}

test('una rifa válida pasa', () => {
  expect(raffleSchema.safeParse(base()).success).toBe(true)
  expect(raffleSchema.safeParse(base({ draw_date: '2026-12-25T02:00:00.000Z' })).success).toBe(true)
  expect(raffleSchema.safeParse(base({ draw_date: '2026-12-25T02:00:00+00:00' })).success).toBe(true)
})

test('dígitos insuficientes → error en digits', () => {
  // 1..1000 necesita 4 dígitos; 0..999 cabe en 3.
  expect(errorsOf(base({ total_tickets: 1000, start_from: 1, digits: 3 })).digits).toMatch(/Dígitos insuficientes.*1000.*4/)
  expect(errorsOf(base({ total_tickets: 1000, start_from: 0, digits: 3 })).digits).toBeUndefined()
  expect(errorsOf(base({ total_tickets: 60000, start_from: 1, digits: 5 })).digits).toBeUndefined()
})

test('paquete con cantidad duplicada → error en packages', () => {
  const e = errorsOf(base({ packages: [{ qty: 1, total: 59 }, { qty: 10, total: 590 }, { qty: 1, total: 50 }] }))
  expect(e.packages).toBe('Cantidad repetida: 1.')
})

test('paquetes: al menos uno, qty > 0, total ≥ 0', () => {
  expect(errorsOf(base({ packages: [] })).packages).toBe('Agrega al menos un paquete de precio.')
  expect(errorsOf(base({ packages: [{ qty: 0, total: 1 }] })).packages).toMatch(/Cantidad: mínimo 1/)
  expect(errorsOf(base({ packages: [{ qty: 2, total: -1 }] })).packages).toMatch(/negativo/)
  expect(errorsOf(base({ packages: [{ qty: 2, total: 1.005 }] })).packages).toMatch(/2 decimales/)
  expect(errorsOf(base({ packages: [{ qty: 2, total: 0 }] })).packages).toBeUndefined()
})

test('código: patrón de la RPC', () => {
  expect(errorsOf(base({ code: 'D-001_x' })).code).toBeUndefined()
  expect(errorsOf(base({ code: 'con espacio' })).code).toMatch(/Código/)
  expect(errorsOf(base({ code: '' })).code).toMatch(/Código/)
  expect(errorsOf(base({ code: 'x'.repeat(31) })).code).toMatch(/Código/)
})

test('textos obligatorios, oportunidades y números', () => {
  const e = errorsOf(base({ name: '  ', title: '', opportunity_offsets: [0], total_tickets: Number.NaN, max_per_reservation: 1.5 }))
  expect(e.name).toBe('Nombre: es obligatorio.')
  expect(e.title).toBe('Título: es obligatorio.')
  expect(e.opportunity_offsets).toMatch(/Oportunidad: mínimo 1/)
  expect(e.total_tickets).toMatch(/Total de boletos/)
  expect(e.max_per_reservation).toMatch(/entero/)
})

test('imágenes: solo URLs del bucket public-assets del proyecto', () => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proj.supabase.co')
  try {
    const own = 'https://proj.supabase.co/storage/v1/object/public/public-assets/11111111-2222-4333-8444-555555555555/prize/a.png'
    expect(errorsOf(base({ prize_images: ['http://x/a.png'] })).prize_images).toMatch(/Sube la imagen/)
    expect(errorsOf(base({ prize_images: ['https://x/a.png'] })).prize_images).toMatch(/Sube la imagen/)
    expect(errorsOf(base({ ticket_prize_image: 'https://x/a.png' })).ticket_prize_image).toMatch(/Sube la imagen/)
    expect(errorsOf(base({ prize_images: [own], ticket_prize_image: own }))).toEqual({})
  } finally {
    vi.unstubAllEnvs()
  }
})
