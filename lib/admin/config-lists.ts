import { z } from 'zod'
import { normalizePhone } from '@/lib/domain/phone'
import { pickSeller } from '@/lib/domain/rotation'

/**
 * Listas de Configuración (portadas, cuentas, vendedores, usuarios): esquemas y helpers puros
 * (cliente y servidor). Espejo de `admin_upsert_payment_account` / `admin_upsert_seller` (0017).
 */

export type ListActionResult =
  | { ok: true; message?: string }
  | { ok: false; error: string; fieldErrors?: Record<string, string> }

// Orden -------------------------------------------------------------------------------------------

/** Lista de ids con el de `index` movido `delta` lugares; null si sale de rango. */
export function moveId(ids: readonly string[], index: number, delta: -1 | 1): string[] | null {
  const to = index + delta
  if (index < 0 || index >= ids.length || to < 0 || to >= ids.length) return null
  const next = [...ids]
  ;[next[index], next[to]] = [next[to], next[index]]
  return next
}

/** Lista completa de ids distintos (lo que exige `admin_reorder`). */
export const reorderSchema = z
  .array(z.uuid())
  .min(1)
  .max(500)
  .refine((ids) => new Set(ids).size === ids.length)

// Cuentas -----------------------------------------------------------------------------------------

export const ACCOUNT_TYPES = ['card', 'oxxo', 'transfer', 'usa'] as const
export type AccountType = (typeof ACCOUNT_TYPES)[number]

export const ACCOUNT_TYPE_LABEL: Record<AccountType, string> = {
  card: 'Tarjeta',
  oxxo: 'OXXO',
  transfer: 'Transferencia',
  usa: 'Estados Unidos',
}

export type AccountDetailField = 'bank' | 'number' | 'holder_name' | 'clabe' | 'account' | 'address'

/** Campos que se capturan (y muestran) para cada tipo; el primero obligatorio va en `ACCOUNT_REQUIRED`. */
export const ACCOUNT_FIELDS: Record<AccountType, readonly AccountDetailField[]> = {
  card: ['bank', 'number', 'holder_name'],
  oxxo: ['bank', 'number', 'holder_name'],
  transfer: ['bank', 'holder_name', 'clabe', 'account'],
  usa: ['bank', 'holder_name', 'account', 'address'],
}

export const ACCOUNT_REQUIRED: Record<AccountType, AccountDetailField> = {
  card: 'number',
  oxxo: 'number',
  transfer: 'clabe',
  usa: 'account',
}

export const ACCOUNT_FIELD_LABEL: Record<AccountDetailField, string> = {
  bank: 'Banco',
  number: 'Número de tarjeta',
  holder_name: 'Titular',
  clabe: 'CLABE',
  account: 'Número de cuenta',
  address: 'Dirección',
}

const ALL_DETAIL_FIELDS: readonly AccountDetailField[] = ['bank', 'number', 'holder_name', 'clabe', 'account', 'address']

const blankToNull = (v: unknown) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v)
const optText = (max: number, label: string) =>
  z.preprocess(blankToNull, z.string().max(max, `${label}: máximo ${max} caracteres.`).nullable())

export const accountSchema = z
  .strictObject({
    id: z.uuid().optional(),
    type: z.enum(ACCOUNT_TYPES, { error: 'Elige el tipo de cuenta.' }),
    bank: optText(100, 'Banco'),
    number: optText(100, 'Número'),
    holder_name: optText(120, 'Titular'),
    clabe: z.preprocess(
      (v) => (typeof v === 'string' ? (v.replace(/\s/g, '') === '' ? null : v.replace(/\s/g, '')) : v),
      z.string().regex(/^[0-9]{18}$/, 'CLABE: escribe los 18 dígitos.').nullable(),
    ),
    account: optText(100, 'Cuenta'),
    address: optText(300, 'Dirección'),
    note: optText(500, 'Nota'),
    active: z.boolean(),
  })
  .superRefine((a, ctx) => {
    const req = ACCOUNT_REQUIRED[a.type]
    if (!a[req]) ctx.addIssue({ code: 'custom', path: [req], message: `${ACCOUNT_FIELD_LABEL[req]}: es obligatorio.` })
  })
  // Los campos que no son del tipo se guardan vacíos (al cambiar de tipo no quedan datos viejos).
  .transform((a) => {
    const out: Record<string, unknown> = { ...a }
    for (const f of ALL_DETAIL_FIELDS) if (!ACCOUNT_FIELDS[a.type].includes(f)) out[f] = null
    return out as typeof a
  })
export type AccountInput = z.input<typeof accountSchema>

export const ACCOUNT_RPC_FIELD_MESSAGES: Partial<Record<string, string>> = {
  type: 'Tipo no válido.',
  bank: 'Banco no válido.',
  number: 'Número no válido.',
  holder_name: 'Titular no válido.',
  clabe: 'CLABE: escribe los 18 dígitos.',
  account: 'Cuenta no válida.',
  address: 'Dirección no válida.',
  note: 'Nota no válida.',
}

// Vendedores --------------------------------------------------------------------------------------

export const sellerSchema = z.strictObject({
  id: z.uuid().optional(),
  name: z
    .string()
    .transform((s) => s.trim())
    .pipe(z.string().min(1, 'Nombre: es obligatorio.').max(60, 'Nombre: máximo 60 caracteres.')),
  phone: z
    .string()
    .transform((s) => normalizePhone(s) ?? '')
    .pipe(z.string().regex(/^[0-9]{10}$/, 'Teléfono: escribe 10 dígitos.')),
  in_rotation: z.boolean(),
})
export type SellerInput = z.input<typeof sellerSchema>

export const SELLER_RPC_FIELD_MESSAGES: Partial<Record<string, string>> = {
  name: 'Nombre no válido.',
  phone: 'Teléfono: escribe 10 dígitos.',
}

export const SELLER_HAS_USER_MESSAGE = 'Este vendedor tiene un usuario del panel; quítale el acceso primero.'

type RotationSeller = { id: string; in_rotation: boolean; sort_order: number }

/**
 * Vendedor en turno de la rotación general del cliente (la que usa `pick_seller` cuando la rifa no tiene
 * vendedores asignados): los `in_rotation` en orden `sort_order, id` y `pickSeller` con el minuto UTC.
 */
export function sellerOnShift<T extends RotationSeller>(sellers: readonly T[], at: Date): T | null {
  const rotation = sellers
    .filter((s) => s.in_rotation)
    .sort((a, b) => a.sort_order - b.sort_order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return pickSeller(rotation, at)
}

// Usuarios ----------------------------------------------------------------------------------------

export const INVITE_ROLES = ['admin', 'seller'] as const
export type InviteRole = (typeof INVITE_ROLES)[number]

export const inviteSchema = z
  .strictObject({
    email: z
      .string()
      .transform((s) => s.trim().toLowerCase())
      .pipe(z.email('Correo no válido.').max(254, 'Correo demasiado largo.')),
    role: z.enum(INVITE_ROLES, { error: 'Elige el rol.' }),
    seller_id: z.preprocess((v) => (v === '' ? null : v), z.uuid('Elige el vendedor.').nullable()),
  })
  .superRefine((v, ctx) => {
    if (v.role === 'seller' && !v.seller_id) ctx.addIssue({ code: 'custom', path: ['seller_id'], message: 'Elige el vendedor.' })
  })
  .transform((v) => ({ ...v, seller_id: v.role === 'seller' ? v.seller_id : null }))
export type InviteInput = z.input<typeof inviteSchema>

export const INVITE_SEND_FAILED = 'No se pudo enviar la invitación; intenta más tarde.'

/**
 * Resultado de "Invitar" igual para correo nuevo, cuenta existente, cuenta pendiente o superadmin: no revela
 * si el correo ya tiene cuenta en la plataforma.
 */
export function inviteDoneMessage(email: string): string {
  return `Listo: ${email} tiene acceso. Si aún no tiene contraseña, recibirá un correo para definirla.`
}

export type MemberStatus = 'invited' | 'active'
export const MEMBER_STATUS_LABEL: Record<MemberStatus, string> = { invited: 'Invitación enviada', active: 'Activo' }

/** "Invitación enviada" mientras el usuario de Auth no ha confirmado su correo ni entrado nunca. */
export function memberStatus(user: { email_confirmed_at?: string | null; last_sign_in_at?: string | null }): MemberStatus {
  return !user.email_confirmed_at && !user.last_sign_in_at ? 'invited' : 'active'
}

const HOST_RE = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?$/

/**
 * URL de aceptación (invitación o recuperación) en el host de la request: `http` para `localhost` /
 * `*.localhost` (desarrollo), `https` para el resto. Host con caracteres raros → null. `path`: `/admin/aceptar`
 * en los clientes, `/super/aceptar` en la plataforma.
 */
export function inviteRedirectUrl(host: string, path: '/admin/aceptar' | '/super/aceptar' = '/admin/aceptar'): string | null {
  const h = host.trim().toLowerCase()
  if (!HOST_RE.test(h)) return null
  const name = h.replace(/:[0-9]+$/, '')
  const local = name === 'localhost' || name.endsWith('.localhost')
  return `${local ? 'http' : 'https'}://${h}${path}`
}
