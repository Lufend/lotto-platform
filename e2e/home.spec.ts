import { test, expect } from '@playwright/test'

test('home del cliente demo: estructura pública', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('link', { name: 'MÉTODOS DE PAGO' })).toHaveAttribute('href', '/pagos')
  await expect(page.getByRole('link', { name: 'VER DISPONIBLES' })).toHaveAttribute('href', /-lista$/)
  await expect(page.getByRole('link', { name: 'SUBE TU PAGO' }).first()).toHaveAttribute('href', /-verificador$/)
  await expect(page.getByText('ÉSTOS SORTEOS SON SEGUROS')).toBeVisible()
  await expect(page.getByRole('link', { name: /WhatsApp/ })).toHaveAttribute(
    'href',
    /api\.whatsapp\.com\/send\?phone=521899000000\d/,
  )
  await expect(page.getByRole('link', { name: 'Aviso de privacidad' })).toHaveAttribute('href', '/aviso-privacidad')
  await expect(page.getByText('CONTÁCTANOS')).toBeVisible()
})

// Sin JS React no revela los límites de Suspense (limitación del streaming de Next), así que se
// verifica la regla CSS que oculta el splash sola: se inyecta un clon y se espera a que termine.
test('el splash se oculta solo por CSS a los 3 s (sin depender de JS)', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => {
    const d = document.createElement('div')
    d.id = 'splash-probe'
    d.className = 'splash fixed inset-0 z-50 bg-white'
    document.body.appendChild(d)
  })
  await expect(page.locator('#splash-probe')).toBeVisible()
  await page.waitForTimeout(3600)
  const st = await page.locator('#splash-probe').evaluate((el) => {
    const c = getComputedStyle(el)
    return { v: c.visibility, p: c.pointerEvents, o: c.opacity }
  })
  expect(st).toEqual({ v: 'hidden', p: 'none', o: '0' })
})
