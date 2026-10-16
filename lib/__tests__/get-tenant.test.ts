import { expect, test, vi } from 'vitest'

vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('next/cache', () => ({ cacheLife: () => {}, cacheTag: () => {} }))
const notFound = vi.fn(() => {
  throw new Error('NEXT_NOT_FOUND')
})
vi.mock('next/navigation', () => ({ notFound: () => notFound() }))

test('getTenant sin x-tenant-id → notFound() (404), no un error genérico', async () => {
  const { getTenant } = await import('@/lib/tenant')
  await expect(getTenant()).rejects.toThrow('NEXT_NOT_FOUND')
  expect(notFound).toHaveBeenCalledTimes(1)
})

test('getTenantId sin x-tenant-id → notFound() (404)', async () => {
  const { getTenantId } = await import('@/lib/tenant')
  await expect(getTenantId()).rejects.toThrow('NEXT_NOT_FOUND')
})
