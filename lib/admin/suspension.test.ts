import { beforeEach, expect, test, vi } from 'vitest'

const state: { status: string | null; error: { code: string; message: string } | null; calls: number } = {
  status: 'active',
  error: null,
  calls: 0,
}

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    from: (table: string) => {
      expect(table).toBe('tenants')
      return {
        select: () => ({
          eq: (_col: string, id: string) => ({
            maybeSingle: async () => {
              state.calls++
              expect(id).toBe(TENANT)
              return state.error ? { data: null, error: state.error } : { data: state.status ? { status: state.status } : null, error: null }
            },
          }),
        }),
      }
    },
  }),
}))

const TENANT = '8a1f6c1e-0000-4000-8000-000000000001'
const { isWriteBlocked, suspendedWriteError } = await import('./suspension')

beforeEach(() => {
  state.status = 'active'
  state.error = null
  state.calls = 0
})

test('isWriteBlocked: solo suspendido y no superadmin', () => {
  expect(isWriteBlocked('admin', 'suspended')).toBe(true)
  expect(isWriteBlocked('seller', 'suspended')).toBe(true)
  expect(isWriteBlocked('superadmin', 'suspended')).toBe(false)
  expect(isWriteBlocked('admin', 'active')).toBe(false)
  expect(isWriteBlocked('admin', null)).toBe(false)
})

test('suspendedWriteError: cliente suspendido → "Este sitio está suspendido"', async () => {
  state.status = 'suspended'
  expect(await suspendedWriteError({ role: 'admin', tenantId: TENANT })).toBe('Este sitio está suspendido')
  expect(await suspendedWriteError({ role: 'seller', tenantId: TENANT })).toBe('Este sitio está suspendido')
})

test('suspendedWriteError: activo → null', async () => {
  expect(await suspendedWriteError({ role: 'admin', tenantId: TENANT })).toBeNull()
})

test('suspendedWriteError: el superadmin de plataforma no se bloquea (ni se consulta)', async () => {
  state.status = 'suspended'
  expect(await suspendedWriteError({ role: 'superadmin', tenantId: TENANT })).toBeNull()
  expect(state.calls).toBe(0)
})

test('suspendedWriteError: error de lectura → bloquea con el error genérico', async () => {
  const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
  state.error = { code: 'XX000', message: 'boom' }
  expect(await suspendedWriteError({ role: 'admin', tenantId: TENANT })).toBe('Ocurrió un error, intenta de nuevo.')
  spy.mockRestore()
})
