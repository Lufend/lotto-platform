import 'server-only'
import { refresh } from 'next/cache'
import { createServerSupabase } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import { MESSAGES, logApiError, rpcFieldError } from '@/lib/api/errors'
import { invalidateTenantPublicData } from '@/lib/admin/cache'
import { memberStatus, type AccountType, type ListActionResult, type MemberStatus } from '@/lib/admin/config-lists'
import type { Role } from '@/lib/admin/member'

/**
 * Datos y RPCs de las listas de Configuración (portadas, cuentas, vendedores, usuarios).
 * Los loaders leen con el cliente de sesión (RLS: admin de su cliente) filtrando por `tenantId` del
 * miembro; los usuarios usan service role (correos de Auth) y solo después de `requireMember` admin.
 */

export type CoverRow = { id: string; image_url: string; raffle_id: string | null; sort_order: number }
export type RaffleOption = { id: string; code: string; name: string }
export type AccountRow = {
  id: string
  type: AccountType
  bank: string | null
  number: string | null
  holder_name: string | null
  clabe: string | null
  account: string | null
  address: string | null
  note: string | null
  active: boolean
  sort_order: number
}
export type SellerRow = { id: string; name: string; phone: string; in_rotation: boolean; sort_order: number }
export type MemberView = {
  id: string
  userId: string
  email: string
  role: Exclude<Role, 'superadmin'>
  sellerId: string | null
  sellerName: string | null
  status: MemberStatus
  createdAt: string
}

const byOrder = <T extends { id: string; sort_order: number }>(a: T, b: T) =>
  a.sort_order - b.sort_order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

async function selectOrdered<T extends { id: string; sort_order: number }>(table: string, columns: string, tenantId: string): Promise<T[]> {
  const supabase = await createServerSupabase()
  const { data, error } = await supabase.from(table).select(columns).eq('tenant_id', tenantId).order('sort_order').order('id')
  if (error) throw new Error(`No se pudo leer ${table}: ${error.code ?? 'error'}`)
  return ((data ?? []) as unknown as T[]).sort(byOrder)
}

export const loadCovers = (tenantId: string) =>
  selectOrdered<CoverRow>('covers', 'id, image_url, raffle_id, sort_order', tenantId)

export const loadAccounts = (tenantId: string) =>
  selectOrdered<AccountRow>(
    'payment_accounts',
    'id, type, bank, number, holder_name, clabe, account, address, note, active, sort_order',
    tenantId,
  )

export const loadSellers = (tenantId: string) =>
  selectOrdered<SellerRow>('sellers', 'id, name, phone, in_rotation, sort_order', tenantId)

export async function loadRaffleOptions(tenantId: string): Promise<RaffleOption[]> {
  const supabase = await createServerSupabase()
  const { data, error } = await supabase.from('raffles').select('id, code, name').eq('tenant_id', tenantId).order('created_at', { ascending: false })
  if (error) throw new Error(`No se pudo leer las rifas: ${error.code ?? 'error'}`)
  return (data ?? []) as RaffleOption[]
}

/**
 * Miembros del cliente (sin superadmins: `tenant_id` nulo) con correo y estado de su usuario de Auth.
 * Service role: llamar SOLO tras `requireMember(['admin','superadmin'])` y con su `tenantId`.
 */
export async function loadMembers(tenantId: string): Promise<MemberView[]> {
  const db = createServiceClient()
  const { data, error } = await db
    .from('members')
    .select('id, user_id, role, seller_id, created_at, sellers(name)')
    .eq('tenant_id', tenantId)
    .in('role', ['admin', 'seller'])
    .order('created_at')
  if (error) throw new Error(`No se pudo leer los usuarios: ${error.code ?? 'error'}`)
  type Row = { id: string; user_id: string; role: 'admin' | 'seller'; seller_id: string | null; created_at: string; sellers: { name: string } | null }
  const rows = (data ?? []) as unknown as Row[]
  return Promise.all(
    rows.map(async (r) => {
      const { data: u, error: uErr } = await db.auth.admin.getUserById(r.user_id)
      if (uErr) logApiError('admin_members:get_user', uErr)
      const user = u?.user
      return {
        id: r.id,
        userId: r.user_id,
        email: user?.email ?? '(sin correo)',
        role: r.role,
        sellerId: r.seller_id,
        sellerName: r.sellers?.name ?? null,
        status: user ? memberStatus(user) : 'active',
        createdAt: r.created_at,
      } satisfies MemberView
    }),
  )
}

const INVALID = 'Revisa los campos marcados.'
const GONE = 'Ya no existe; recarga la página.'

/**
 * Llama una RPC `admin_*` con la sesión del usuario. Errores → texto en español: `invalid_input` con
 * campo → error del campo (`fieldMessages` o `special` para DETAIL que no son campos, p. ej.
 * 'seller_has_user'). Éxito → invalida los datos públicos del cliente y refresca la página.
 */
export async function runListRpc(
  name: string,
  args: Record<string, unknown>,
  tenantId: string,
  opts: { fieldMessages?: Partial<Record<string, string>>; special?: Partial<Record<string, string>> } = {},
): Promise<ListActionResult> {
  const supabase = await createServerSupabase()
  const { error } = await supabase.rpc(name, args)
  if (error) {
    const { code, field } = rpcFieldError(error)
    if (code === 'internal') {
      logApiError(name, error)
      return { ok: false, error: MESSAGES.internal }
    }
    if (code === 'not_found') return { ok: false, error: GONE }
    if (code === 'invalid_input' && field) {
      const special = opts.special && Object.hasOwn(opts.special, field) ? opts.special[field] : undefined
      if (special) return { ok: false, error: special }
      const msg = (opts.fieldMessages && Object.hasOwn(opts.fieldMessages, field) && opts.fieldMessages[field]) || MESSAGES.invalid_input
      return { ok: false, error: INVALID, fieldErrors: { [field]: msg } }
    }
    return { ok: false, error: MESSAGES[code] }
  }
  invalidateTenantPublicData(tenantId)
  refresh()
  return { ok: true }
}
