import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { test as setup, expect } from '@playwright/test'
import { hasCredentials, loginAs, storageStatePath } from './admin-helpers'

// Una sesión por rol, reutilizable vía storageState por las specs del panel.
for (const role of ['admin', 'seller'] as const) {
  setup(`sesión ${role}`, async ({ page }) => {
    setup.skip(!hasCredentials(role), 'Sin usuarios E2E: ejecuta npm run e2e:users')
    await loginAs(page, role)
    await expect(page.getByRole('heading', { name: /^(Inicio|Tus números)$/ })).toBeVisible()
    mkdirSync(path.dirname(storageStatePath(role)), { recursive: true })
    await page.context().storageState({ path: storageStatePath(role) })
  })
}
