import { describe, expect, test } from 'vitest'
import { cleanPrivacyHtml, cleanPrizeHtml } from '@/lib/admin/html-save'

describe('saneo de HTML al guardar', () => {
  test('premio: quita script/atributos peligrosos y deja color', () => {
    expect(cleanPrizeHtml('<p onclick="x()" style="color: red; background: url(x)">Hola<script>alert(1)</script></p>')).toBe(
      '<p style="color: red">Hola</p>',
    )
  })
  test('premio: vacío o solo basura → null', () => {
    expect(cleanPrizeHtml('')).toBeNull()
    expect(cleanPrizeHtml('   ')).toBeNull()
    expect(cleanPrizeHtml(null)).toBeNull()
    expect(cleanPrizeHtml('<script>alert(1)</script>')).toBeNull()
  })
  test('aviso: solo enlaces http(s)/mailto y etiquetas permitidas', () => {
    expect(cleanPrivacyHtml('<a href="javascript:alert(1)">x</a><a href="https://a.mx" target="_blank">y</a><img src=x onerror=1>')).toBe(
      '<a>x</a><a href="https://a.mx">y</a>',
    )
    expect(cleanPrivacyHtml(undefined)).toBeNull()
  })
})
