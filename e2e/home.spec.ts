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
