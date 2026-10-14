import { sanitizePrizeHtml } from '../prize-html'

test('conserva formato básico y color', () => {
  const out = sanitizePrizeHtml('<p><strong style="color: #ff0000">Premio</strong> <em>1</em></p>')
  expect(out).toBe('<p><strong style="color: #ff0000">Premio</strong> <em>1</em></p>')
})

test('quita style que no sea color y valores raros', () => {
  expect(sanitizePrizeHtml('<span style="position:fixed;color:red">x</span>')).toBe('<span style="color: red">x</span>')
  expect(sanitizePrizeHtml('<span style="background:url(javascript:alert(1))">x</span>')).toBe('<span>x</span>')
  expect(sanitizePrizeHtml('<span style="color: expression(alert(1))">x</span>')).toBe('<span>x</span>')
})

test('elimina scripts, eventos, enlaces e imágenes', () => {
  const out = sanitizePrizeHtml('<p onclick="x()">a<script>alert(1)</script><a href="javascript:x">b</a><img src=x onerror=y></p>')
  expect(out).toBe('<p>ab</p>')
})

test('el hook no se queda registrado (otros usos de DOMPurify no se ven afectados)', async () => {
  sanitizePrizeHtml('<span style="position:fixed">x</span>')
  const DOMPurify = (await import('isomorphic-dompurify')).default
  expect(DOMPurify.sanitize('<span style="position:fixed">x</span>')).toContain('position:fixed')
})
