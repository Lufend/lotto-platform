import { vi } from 'vitest'

// `'use cache'` + cacheLife/cacheTag (p. ej. `loadPublicTenant`) lanzan fuera de Next: no-ops en pruebas de BD.
vi.mock('next/cache', () => ({ cacheLife: () => {}, cacheTag: () => {} }))
