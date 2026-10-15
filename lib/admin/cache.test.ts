import { beforeEach, expect, test, vi } from 'vitest'

const updateTag = vi.fn()
const revalidateTag = vi.fn()
vi.mock('next/cache', () => ({ updateTag, revalidateTag }))

const { invalidateTenantPublicData, tenantTag } = await import('./cache')

beforeEach(() => {
  updateTag.mockClear()
  revalidateTag.mockClear()
})

test('invalidateTenantPublicData usa updateTag con tenant:<id>', () => {
  invalidateTenantPublicData('8a1f6c1e-0000-4000-8000-000000000001')
  expect(updateTag).toHaveBeenCalledTimes(1)
  expect(updateTag).toHaveBeenCalledWith('tenant:8a1f6c1e-0000-4000-8000-000000000001')
  expect(revalidateTag).not.toHaveBeenCalled()
  expect(tenantTag('x')).toBe('tenant:x')
})
