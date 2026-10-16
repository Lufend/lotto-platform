import { test, expect } from '@playwright/test'
import { lockResource, unlockResource } from './phone-lock'
import { withTestIp } from './test-ip'

test.use(withTestIp('smoke'))

test('resuelve el cliente demo y aplica su tema', async ({ page }) => {
  // admin-settings.spec cambia el color de marca un momento y lo restaura.
  await lockResource('demo-theme')
  try {
    await checkTheme(page)
  } finally {
    unlockResource('demo-theme')
  }
})

async function checkTheme(page: import('@playwright/test').Page) {
  await page.goto('/')
  await expect(page).toHaveTitle(/Demo/)
  const brand = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--brand').trim())
  expect(brand).toBe('#CB3C35')
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#CB3C35')
  await expect(page.locator('html')).toHaveAttribute('lang', 'es-MX')
  await expect(page.getByRole('heading', { level: 1, name: 'Demo' })).toBeVisible()
}

test('host desconocido', async ({ page }) => {
  await page.goto('http://nadie.localhost:3000/')
  await expect(page.getByText('Sitio no configurado')).toBeVisible()
})
