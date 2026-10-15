import { expect, test, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import PublicError from '@/app/(public)/error'
import GlobalError from '@/app/global-error'

const err = Object.assign(new Error('x'), { digest: 'd1' })

test('error.tsx público: textos en español, REINTENTAR y VOLVER AL INICIO', () => {
  const html = renderToStaticMarkup(createElement(PublicError, { error: err, reset: vi.fn() }))
  expect(html).toContain('Algo salió mal')
  expect(html).toContain('REINTENTAR')
  expect(html).toMatch(/<a[^>]*href="\/"[^>]*>VOLVER AL INICIO<\/a>/)
})

test('global-error.tsx: documento propio en español', () => {
  const html = renderToStaticMarkup(createElement(GlobalError, { error: err, reset: vi.fn() }))
  expect(html).toContain('<html lang="es-MX">')
  expect(html).toContain('Algo salió mal')
  expect(html).toContain('REINTENTAR')
  expect(html).toContain('VOLVER AL INICIO')
})
