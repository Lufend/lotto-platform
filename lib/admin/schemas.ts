import { z } from 'zod'
import { MX_STATES } from '@/lib/domain/states'
import { tenantSettingsWriteSchema } from '@/lib/tenant-settings'
import { keptOrPublicAssetUrl } from '@/lib/admin/asset-url'

/**
 * Esquemas del panel (cliente y servidor). Espejo de las reglas de `admin_upsert_raffle`
 * (0017_admin_config.sql): el formulario valida al instante y la Server Action vuelve a validar.
 */

const int = (min: number, max: number, label: string) =>
  z
    .number({ error: `${label}: escribe un número.` })
    .int(`${label}: debe ser un número entero.`)
    .min(min, `${label}: mínimo ${min.toLocaleString('es-MX')}.`)
    .max(max, `${label}: máximo ${max.toLocaleString('es-MX')}.`)

const text = (min: number, max: number, label: string) =>
  z
    .string()
    .max(max, `${label}: máximo ${max.toLocaleString('es-MX')} caracteres.`)
    .refine((s) => s.trim().length >= min, `${label}: es obligatorio.`)

const optionalText = (max: number, label: string) =>
  z.string().max(max, `${label}: máximo ${max.toLocaleString('es-MX')} caracteres.`).nullable()

/** Mismo patrón que la RPC: letras, números, guion y guion bajo (1–30). */
export const RAFFLE_CODE_RE = /^[A-Za-z0-9_-]{1,30}$/

export const packageSchema = z.object({
  qty: int(1, 1_000_000, 'Cantidad'),
  total: z
    .number({ error: 'Total: escribe un número.' })
    .min(0, 'Total: no puede ser negativo.')
    .max(9_999_999_999.99, 'Total: demasiado grande.')
    .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, 'Total: máximo 2 decimales.'),
})

/** Imágenes ya guardadas de la rifa: pasan sin validar (solo se valida una imagen que cambia). */
export type RaffleImages = { prize_images: readonly string[]; ticket_prize_image: string | null }
const NO_RAFFLE_IMAGES: RaffleImages = { prize_images: [], ticket_prize_image: null }

/** Esquema de la rifa; `kept` = imágenes ya guardadas (URLs antiguas que se reenvían sin cambios). */
export const raffleSchemaFor = (kept: RaffleImages) => z
  .object({
    id: z.uuid().optional(),
    code: z.string().regex(RAFFLE_CODE_RE, 'Código: de 1 a 30 letras, números, guion o guion bajo (sin espacios).'),
    name: text(1, 100, 'Nombre'),
    title: text(1, 200, 'Título'),
    total_tickets: int(1, 1_000_000, 'Total de boletos'),
    digits: int(1, 10, 'Dígitos'),
    start_from: int(0, 1_000_000_000, 'Inicio'),
    draw_date: z.iso.datetime({ offset: true, error: 'Fecha del sorteo no válida.' }).nullable(),
    date_mode: z.enum(['DATE', 'SOLD_OUT']),
    is_active: z.boolean(),
    is_ready_for_sale: z.boolean(),
    // Imágenes nuevas: solo del bucket propio (misma ruta que `panel_j_asset_url`, 0027; el tenant lo revisa la
    // acción). Las ya guardadas pasan tal cual (`panel_j_asset_url_kept`, 0031).
    prize_images: z.array(keptOrPublicAssetUrl(kept.prize_images)).max(20, 'Máximo 20 imágenes del premio.'),
    ticket_prize_image: keptOrPublicAssetUrl([kept.ticket_prize_image]).nullable(),
    prize_html: optionalText(50_000, 'Descripción del premio'),
    packages: z
      .array(packageSchema)
      .min(1, 'Agrega al menos un paquete de precio.')
      .max(200, 'Máximo 200 paquetes.')
      .superRefine((pkgs, ctx) => {
        const seen = new Set<number>()
        pkgs.forEach((p, i) => {
          if (seen.has(p.qty)) {
            ctx.addIssue({ code: 'custom', path: [i, 'qty'], message: `Cantidad repetida: ${p.qty}.` })
          }
          seen.add(p.qty)
        })
      }),
    opportunity_type: z.enum(['direct', 'inverse', 'mixed']),
    opportunity_offsets: z.array(int(1, 100_000_000, 'Oportunidad')).max(20, 'Máximo 20 oportunidades.'),
    is_sign: z.boolean(),
    is_free: z.boolean(),
    reservation_minutes: int(1, 525_600, 'Minutos para pagar').nullable(),
    show_taken: z.boolean(),
    max_per_reservation: int(1, 100_000, 'Máximo por apartado'),
    reserved_ticket_message: optionalText(2000, 'Mensaje del boleto apartado'),
    extra_message: optionalText(2000, 'Mensaje adicional'),
    reminder_1: optionalText(2000, 'Recordatorio 1'),
    reminder_2: optionalText(2000, 'Recordatorio 2'),
    seller_ids: z.array(z.uuid()).max(200, 'Máximo 200 vendedores.'),
  })
  .superRefine((r, ctx) => {
    if (!Number.isInteger(r.start_from) || !Number.isInteger(r.total_tickets) || !Number.isInteger(r.digits)) return
    const last = r.start_from + r.total_tickets - 1
    const need = String(last).length
    if (r.digits < need) {
      ctx.addIssue({
        code: 'custom',
        path: ['digits'],
        message: `Dígitos insuficientes: el último boleto (${last}) necesita ${need}.`,
      })
    }
  })

export const raffleSchema = raffleSchemaFor(NO_RAFFLE_IMAGES)

export type RaffleInput = z.infer<typeof raffleSchema>
export type RaffleField = keyof RaffleInput

/** Campos que definen la forma de la rifa: no cambian si ya hay boletos (trigger `raffles_shape_guard`). */
export const SHAPE_FIELDS = ['total_tickets', 'digits', 'start_from', 'is_sign'] as const satisfies readonly RaffleField[]

/** Errores de zod → primer mensaje por campo de primer nivel (`packages.1.qty` → `packages`). */
export function fieldErrors(error: z.ZodError): Partial<Record<RaffleField, string>> {
  const out: Partial<Record<RaffleField, string>> = {}
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? '') as RaffleField
    if (key && !out[key]) out[key] = issue.message
  }
  return out
}

/** Texto para un campo que la RPC rechazó (DETAIL); el cliente ya validó el formato. */
export const RPC_FIELD_MESSAGES: Partial<Record<string, string>> = {
  code: 'Ya existe otra rifa con ese código.',
  digits: 'Dígitos insuficientes para el último boleto.',
  packages: 'Revisa los paquetes de precios (cantidades sin repetir, totales ≥ 0).',
  seller_ids: 'Revisa los vendedores asignados.',
  prize_images: 'Revisa las imágenes del premio.',
  ticket_prize_image: 'Revisa la imagen del boleto.',
  draw_date: 'Fecha del sorteo no válida.',
}

/** Valores iniciales de una rifa nueva (mismos defaults que la tabla `raffles`). */
export function emptyRaffle(): RaffleInput {
  return {
    code: '',
    name: '',
    title: '',
    total_tickets: 1000,
    digits: 4,
    start_from: 1,
    draw_date: null,
    date_mode: 'DATE',
    is_active: true,
    is_ready_for_sale: false,
    prize_images: [],
    ticket_prize_image: null,
    prize_html: null,
    packages: [{ qty: 1, total: 50 }],
    opportunity_type: 'direct',
    opportunity_offsets: [],
    is_sign: false,
    is_free: false,
    reservation_minutes: null,
    show_taken: true,
    max_per_reservation: 500,
    reserved_ticket_message: null,
    extra_message: null,
    reminder_1: null,
    reminder_2: null,
    seller_ids: [],
  }
}

// Cliente (tenants) ---------------------------------------------------------------------------------
// Espejo de `admin_update_tenant` (0017, 0028). Cada sección del panel guarda solo sus claves; `faq` y
// `settings` se envían completos (la RPC reemplaza el objeto entero).

/** Color hex `#RRGGBB` (misma regla que la RPC). */
export const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/
/** Usuario/id de redes (misma regla que la RPC). */
export const SOCIAL_ID_RE = /^[A-Za-z0-9._]{1,60}$/
export const SOCIAL_URL_MESSAGE = 'Escribe solo el usuario o id, sin la URL'

/** Texto opcional: vacío o solo espacios → null. */
const blankToNull = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? null : v)

const socialId = (label: string, stripAt: boolean) =>
  z.preprocess(
    (v) => {
      if (typeof v !== 'string') return v
      let s = v.trim()
      if (stripAt) s = s.replace(/^@+/, '')
      return s === '' ? null : s
    },
    z
      .string()
      .superRefine((s, ctx) => {
        if (SOCIAL_ID_RE.test(s)) return
        const looksLikeUrl = /[/:]|\.(com|net)\b/i.test(s)
        ctx.addIssue({
          code: 'custom',
          message: looksLikeUrl ? SOCIAL_URL_MESSAGE : `${label}: solo letras, números, punto y guion bajo (máximo 60).`,
        })
      })
      .nullable(),
  )

/** Esquema de la marca; `keptLogo` = logo ya guardado (pasa sin validar aunque sea una URL antigua). */
export const brandSchemaFor = (keptLogo: string | null) => z.strictObject({
  name: text(1, 100, 'Nombre'),
  logo_url: z.preprocess(blankToNull, keptOrPublicAssetUrl([keptLogo]).nullable()),
  brand_color: z
    .string()
    .trim()
    .regex(HEX_COLOR_RE, 'Color: escribe un hex de 6 dígitos, p. ej. #CB3C35.')
    .transform((s) => s.toUpperCase()),
  invert_color: z.boolean(),
})
export const brandSchema = brandSchemaFor(null)
export type BrandInput = z.input<typeof brandSchema>

export const faqItemSchema = z.object({
  q: text(1, 200, 'Pregunta'),
  a: text(1, 2000, 'Respuesta'),
})

export const contentSchema = z.strictObject({
  phone_country_code: z.string().trim().regex(/^[0-9]{1,3}$/, 'Lada: de 1 a 3 dígitos (México = 52).'),
  primary_phone: z.preprocess(
    (v) => (typeof v === 'string' ? (v.replace(/\D/g, '') === '' ? null : v.replace(/\D/g, '')) : v),
    z.string().regex(/^[0-9]{10}$/, 'Teléfono: escribe 10 dígitos.').nullable(),
  ),
  facebook_id: socialId('Facebook', false),
  instagram_id: socialId('Instagram', true),
  whatsapp_channel_url: z.preprocess(
    blankToNull,
    z.string().trim().regex(/^https:\/\/\S+$/, 'El canal debe ser un enlace https://').max(1000, 'Enlace demasiado largo.').nullable(),
  ),
  payment_warning_text: z.preprocess(blankToNull, optionalText(2000, 'Aviso de pago')),
  faq: z.array(faqItemSchema).max(30, 'Máximo 30 preguntas.'),
  privacy_notice_html: z.preprocess(blankToNull, optionalText(50_000, 'Aviso de privacidad')),
  allowed_states: z
    .array(z.enum(MX_STATES as [string, ...string[]], { error: 'Estado no válido.' }))
    .max(40)
    .refine((a) => new Set(a).size === a.length, 'Estados repetidos.'),
})
export type ContentInput = z.input<typeof contentSchema>

/** Parche aceptado por `admin_update_tenant` (todas las claves opcionales, sin extras); `keptLogo` = logo guardado. */
export const tenantPatchSchemaFor = (keptLogo: string | null) => z.strictObject({
  ...brandSchemaFor(keptLogo).partial().shape,
  ...contentSchema.partial().shape,
  settings: tenantSettingsWriteSchema.optional(),
})
export const tenantPatchSchema = tenantPatchSchemaFor(null)
export type TenantPatch = z.output<typeof tenantPatchSchema>

/** Errores de zod → primer mensaje por clave de primer nivel (`faq.2.q` → `faq`). */
export function issuesByKey(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {}
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? '_')
    if (!out[key]) out[key] = issue.message
  }
  return out
}

/** Mensaje general de la FAQ cuando el problema está en preguntas concretas (marcadas una por una). */
export const FAQ_ITEMS_MESSAGE = 'Revisa las preguntas marcadas.'

/**
 * Errores de zod de la FAQ por pregunta y campo: `faq.2.q` → mensaje (primer error de cada campo). Con alguno,
 * la clave `faq` pasa a ser el aviso general (salvo errores de la lista, como "Máximo 30 preguntas.").
 */
export function faqItemErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {}
  for (const issue of error.issues) {
    const [root, index, field] = issue.path
    if (root !== 'faq' || typeof index !== 'number' || (field !== 'q' && field !== 'a')) continue
    const key = `faq.${index}.${field}`
    if (!out[key]) out[key] = issue.message
  }
  return out
}

/** `issuesByKey` más los errores por pregunta de la FAQ (`faq.N.q` / `faq.N.a`). */
export function contentIssues(error: z.ZodError): Record<string, string> {
  const out = issuesByKey(error)
  const items = faqItemErrors(error)
  if (Object.keys(items).length && !error.issues.some((i) => i.path[0] === 'faq' && i.path.length === 1)) out.faq = FAQ_ITEMS_MESSAGE
  return { ...out, ...items }
}

/** Texto por clave que `admin_update_tenant` rechazó (DETAIL). */
export const TENANT_RPC_FIELD_MESSAGES: Partial<Record<string, string>> = {
  name: 'Nombre no válido.',
  logo_url: 'Logo no válido.',
  brand_color: 'Color no válido.',
  phone_country_code: 'Lada no válida.',
  primary_phone: 'Teléfono no válido.',
  facebook_id: SOCIAL_URL_MESSAGE,
  instagram_id: SOCIAL_URL_MESSAGE,
  whatsapp_channel_url: 'El canal debe ser un enlace https://',
  faq: 'Revisa las preguntas frecuentes.',
  allowed_states: 'Revisa los estados permitidos.',
  settings: 'Revisa las opciones (alguna no es válida).',
}
