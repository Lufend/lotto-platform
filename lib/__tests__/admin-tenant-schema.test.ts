import { describe, expect, test, vi } from 'vitest'
import {
  SOCIAL_URL_MESSAGE,
  brandSchema,
  contentSchema,
  issuesByKey,
  tenantPatchSchema,
  type ContentInput,
} from '@/lib/admin/schemas'
import { TIME_ZONE_OPTIONS, isWritableTimeZone, parseSettings, tenantSettingsWriteSchema } from '@/lib/tenant-settings'
import { LIGHT_BRAND_WARNING, brandContrastWarning, contrastRatio, relativeLuminance } from '@/lib/theme'

const settings = (patch: Record<string, unknown> = {}) => ({ ...parseSettings({}), ...patch })

const errorsOf = (schema: { safeParse: (v: unknown) => { success: boolean; error?: unknown } }, v: unknown) => {
  const r = schema.safeParse(v)
  return r.success ? {} : issuesByKey(r.error as never)
}

describe('tenantSettingsWriteSchema (estricto)', () => {
  test('los defaults completos pasan', () => {
    expect(tenantSettingsWriteSchema.safeParse(settings()).success).toBe(true)
  })

  test("zona 'constructor' → error en español", () => {
    const r = tenantSettingsWriteSchema.safeParse(settings({ reservation_date_timezone: 'constructor' }))
    expect(r.success).toBe(false)
    expect(errorsOf(tenantSettingsWriteSchema, settings({ reservation_date_timezone: 'constructor' }))).toEqual({
      reservation_date_timezone: 'Zona horaria no válida.',
    })
  })

  test('zonas: las del selector y null pasan; Guadalajara, minúsculas y basura no', () => {
    for (const { value } of TIME_ZONE_OPTIONS) {
      expect(tenantSettingsWriteSchema.safeParse(settings({ reservation_date_timezone: value })).success).toBe(true)
    }
    expect(tenantSettingsWriteSchema.safeParse(settings({ reservation_date_timezone: null })).success).toBe(true)
    for (const bad of ['America/Guadalajara', 'america/mexico_city', 'toString', '__proto__', '', 'Mars/Base', 123]) {
      expect(tenantSettingsWriteSchema.safeParse(settings({ reservation_date_timezone: bad })).success).toBe(false)
    }
    expect(isWritableTimeZone('America/Mexico_City')).toBe(true)
  })

  test('sin claves faltantes ni extras (la RPC reemplaza el objeto completo)', () => {
    const missing: Record<string, unknown> = settings()
    delete missing.show_folio
    expect(tenantSettingsWriteSchema.safeParse(missing).success).toBe(false)
    expect(tenantSettingsWriteSchema.safeParse(settings({ extra: true })).success).toBe(false)
    expect(tenantSettingsWriteSchema.safeParse(settings({ phone_format: 'east' })).success).toBe(false)
    // Claves retiradas tras §13: ya no se aceptan al guardar.
    expect(tenantSettingsWriteSchema.safeParse(settings({ after_reserve: 'whatsapp' })).success).toBe(false)
    expect(tenantSettingsWriteSchema.safeParse(settings({ include_previous_unpaid: true })).success).toBe(false)
    expect(tenantSettingsWriteSchema.safeParse(settings({ unpaid_label: 'x'.repeat(61) })).success).toBe(false)
  })

  test('parseSettings sigue tolerante: zona inválida guardada → null', () => {
    expect(parseSettings({ reservation_date_timezone: 'constructor' }).reservation_date_timezone).toBeNull()
  })
})

describe('marca', () => {
  const brand = { name: 'Demo', logo_url: null, brand_color: '#cb3c35', invert_color: false }

  test('color válido se normaliza a mayúsculas', () => {
    const r = brandSchema.safeParse(brand)
    expect(r.success && r.data.brand_color).toBe('#CB3C35')
  })

  test("color 'red' → error", () => {
    expect(errorsOf(brandSchema, { ...brand, brand_color: 'red' }).brand_color).toMatch(/hex de 6 dígitos/)
    expect(brandSchema.safeParse({ ...brand, brand_color: '#abc' }).success).toBe(false)
  })

  test('nombre obligatorio; logo solo del bucket public-assets del proyecto', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proj.supabase.co')
    try {
      expect(errorsOf(brandSchema, { ...brand, name: '  ' }).name).toBe('Nombre: es obligatorio.')
      expect(brandSchema.safeParse({ ...brand, logo_url: 'http://x.com/a.png' }).success).toBe(false)
      expect(errorsOf(brandSchema, { ...brand, logo_url: 'https://x.com/a.png' }).logo_url).toMatch(/Sube la imagen/)
      expect(brandSchema.safeParse({ ...brand, logo_url: '' }).success).toBe(true)
      const own = 'https://proj.supabase.co/storage/v1/object/public/public-assets/11111111-2222-4333-8444-555555555555/logo/a.png'
      expect(brandSchema.safeParse({ ...brand, logo_url: own }).success).toBe(true)
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

describe('contraste WCAG', () => {
  test('luminancia relativa y razón de contraste', () => {
    expect(relativeLuminance('#FFFFFF')).toBeCloseTo(1, 5)
    expect(relativeLuminance('#000000')).toBeCloseTo(0, 5)
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5)
    expect(contrastRatio('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5)
    expect(contrastRatio('#CB3C35', '#FFFFFF')).toBeCloseTo(4.97, 1)
    expect(contrastRatio('red', '#FFFFFF')).toBeNull()
  })

  test('#F5D000 → advertencia (salvo con texto oscuro)', () => {
    expect(contrastRatio('#F5D000', '#FFFFFF')!).toBeLessThan(3)
    expect(brandContrastWarning('#F5D000')).toBe(LIGHT_BRAND_WARNING)
    expect(LIGHT_BRAND_WARNING).toBe("El color es muy claro para texto sobre blanco; activa 'Texto oscuro'.")
    expect(brandContrastWarning('#F5D000', true)).toBeNull()
  })

  test('colores oscuros sin advertencia; inválido → null', () => {
    expect(brandContrastWarning('#CB3C35')).toBeNull()
    expect(brandContrastWarning('#1D4ED8')).toBeNull()
    expect(brandContrastWarning('rojo')).toBeNull()
  })
})

describe('contenido', () => {
  const content = (patch: Partial<ContentInput> = {}): ContentInput => ({
    phone_country_code: '52',
    primary_phone: '(899) 757 0034',
    facebook_id: 'rifasdemo',
    instagram_id: '@rifas.demo',
    whatsapp_channel_url: 'https://whatsapp.com/channel/abc',
    payment_warning_text: '',
    faq: [{ q: '¿Cómo pago?', a: 'Por transferencia.' }],
    privacy_notice_html: '',
    allowed_states: [],
    ...patch,
  })

  test('normaliza teléfono, quita @ de Instagram y vacíos → null', () => {
    const r = contentSchema.safeParse(content())
    expect(r.success).toBe(true)
    if (!r.success) return
    expect(r.data.primary_phone).toBe('8997570034')
    expect(r.data.instagram_id).toBe('rifas.demo')
    expect(r.data.payment_warning_text).toBeNull()
    expect(r.data.privacy_notice_html).toBeNull()
  })

  test('Facebook con URL → "Escribe solo el usuario o id, sin la URL"', () => {
    expect(errorsOf(contentSchema, content({ facebook_id: 'https://facebook.com/rifasdemo' })).facebook_id).toBe(SOCIAL_URL_MESSAGE)
    expect(errorsOf(contentSchema, content({ facebook_id: 'facebook.com/rifasdemo' })).facebook_id).toBe(SOCIAL_URL_MESSAGE)
    expect(errorsOf(contentSchema, content({ facebook_id: 'rifas demo' })).facebook_id).toMatch(/solo letras/)
  })

  test('canal de WhatsApp solo https; estados de MX_STATES', () => {
    expect(errorsOf(contentSchema, content({ whatsapp_channel_url: 'http://wa.me/x' })).whatsapp_channel_url).toMatch(/https/)
    expect(contentSchema.safeParse(content({ allowed_states: ['JALISCO', 'SONORA'] })).success).toBe(true)
    expect(contentSchema.safeParse(content({ allowed_states: ['JALISCO', 'JALISCO'] })).success).toBe(false)
    expect(contentSchema.safeParse(content({ allowed_states: ['MARTE'] })).success).toBe(false)
  })

  test('FAQ: pregunta y respuesta obligatorias, máximo 30', () => {
    expect(errorsOf(contentSchema, content({ faq: [{ q: '', a: 'x' }] })).faq).toBe('Pregunta: es obligatorio.')
    expect(contentSchema.safeParse(content({ faq: Array.from({ length: 31 }, () => ({ q: 'q', a: 'a' })) })).success).toBe(false)
  })
})

describe('parche', () => {
  test('tenantPatchSchema rechaza claves desconocidas y acepta secciones parciales', () => {
    expect(tenantPatchSchema.safeParse({ brand_color: '#1D4ED8' }).success).toBe(true)
    expect(tenantPatchSchema.safeParse({ status: 'active' }).success).toBe(false)
    expect(tenantPatchSchema.safeParse({ settings: { show_folio: true } }).success).toBe(false)
    expect(tenantPatchSchema.safeParse({ templates: { reminder: 'x' } }).success).toBe(false)
  })
})

describe('contentIssues (FAQ por pregunta)', () => {
  test('errores por pregunta y campo; aviso general', async () => {
    const { contentIssues, FAQ_ITEMS_MESSAGE } = await import('@/lib/admin/schemas')
    const r = contentSchema.safeParse({
      phone_country_code: '52', primary_phone: '', facebook_id: '', instagram_id: '', whatsapp_channel_url: '',
      payment_warning_text: '', privacy_notice_html: '', allowed_states: [],
      faq: [{ q: 'ok', a: 'ok' }, { q: '', a: 'x' }, { q: 'q', a: '' }],
    })
    expect(r.success).toBe(false)
    const e = contentIssues(r.error!)
    expect(e['faq.1.q']).toBe('Pregunta: es obligatorio.')
    expect(e['faq.2.a']).toBe('Respuesta: es obligatorio.')
    expect(e['faq.0.q']).toBeUndefined()
    expect(e.faq).toBe(FAQ_ITEMS_MESSAGE)
  })

  test('error de la lista (más de 30) se conserva', async () => {
    const { contentIssues } = await import('@/lib/admin/schemas')
    const r = contentSchema.safeParse({
      phone_country_code: '52', primary_phone: '', facebook_id: '', instagram_id: '', whatsapp_channel_url: '',
      payment_warning_text: '', privacy_notice_html: '', allowed_states: [],
      faq: Array.from({ length: 31 }, () => ({ q: 'q', a: 'a' })),
    })
    expect(contentIssues(r.error!).faq).toBe('Máximo 30 preguntas.')
  })
})
