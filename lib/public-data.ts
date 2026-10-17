import 'server-only'
import { cache } from 'react'
import { createPublicClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import { parseSettings, type TenantSettings } from '@/lib/tenant-settings'
import type { PricePackage } from '@/lib/domain/pricing'
import type { OpportunityType } from '@/lib/domain/opportunities'
import { parseDraws, type PublicDraw } from '@/lib/domain/roulette'

export type PublicRaffle = {
  id: string
  tenant_id: string
  code: string
  name: string
  title: string
  total_tickets: number
  digits: number
  start_from: number
  draw_date: string | null
  date_mode: 'DATE' | 'SOLD_OUT'
  is_active: boolean
  opportunity_type: OpportunityType
  opportunity_offsets: number[]
  is_sign: boolean
  is_free: boolean
  show_taken: boolean
  max_per_reservation: number
  prize_images: string[]
  ticket_prize_image: string | null
  prize_html: string | null
  winner_name: string | null
  /** Número ganador con ceros a la izquierda (texto), o null. */
  winner_ticket: string | null
  winner_image: string | null
  currency: string
}

export type PaymentAccount = {
  id: string
  tenant_id: string
  type: string
  bank: string | null
  number: string | null
  holder_name: string | null
  clabe: string | null
  account: string | null
  address: string | null
  note: string | null
  sort_order: number
}

export type TenantConfig = {
  settings: TenantSettings
}

const RAFFLE_COLUMNS =
  'id, tenant_id, code, name, title, total_tickets, digits, start_from, draw_date, date_mode, is_active, opportunity_type, opportunity_offsets, is_sign, is_free, show_taken, max_per_reservation, prize_images, ticket_prize_image, prize_html, winner_name, winner_ticket, winner_image, currency'

/**
 * Error de lectura. Si la petición se canceló (Next aborta los renders de validación de dev o cuando el
 * cliente se va), supabase-js lo devuelve como `AbortError: …` en el mensaje: se relanza con
 * `name = 'AbortError'`, que Next ignora en vez de registrarlo como error del servidor.
 */
function fail(what: string, message: string): never {
  const err = new Error(`No se pudo cargar ${what}: ${message}`)
  if (isAbortMessage(message)) err.name = 'AbortError'
  throw err
}

/** `true` si el mensaje de error de supabase-js corresponde a una petición cancelada. */
function isAbortMessage(message: string | null | undefined): boolean {
  return /^AbortError\b|operation was aborted/i.test(message ?? '')
}

/** Settings (con defaults) del cliente. Usa service role: `tenants` no es público. */
async function getTenantConfigImpl(tenantId: string): Promise<TenantConfig> {
  const { data, error } = await createServiceClient()
    .from('tenants')
    .select('settings')
    .eq('id', tenantId)
    .maybeSingle()
  if (error) fail('la configuración', error.message)
  return { settings: parseSettings(data?.settings) }
}

/** Rifas visibles del cliente, la de sorteo más reciente primero (sin fecha al final). */
async function listPublicRafflesImpl(tenantId: string): Promise<PublicRaffle[]> {
  const { data, error } = await createPublicClient()
    .from('public_raffles')
    .select(RAFFLE_COLUMNS)
    .eq('tenant_id', tenantId)
    .order('draw_date', { ascending: false, nullsFirst: false })
  if (error) fail('las rifas', error.message)
  return (data ?? []) as unknown as PublicRaffle[]
}

/** Rifa por código, sin distinguir mayúsculas pero con coincidencia exacta (se escapan % _ \). */
async function getPublicRaffleByCodeImpl(tenantId: string, code: string): Promise<PublicRaffle | null> {
  const pattern = code.replace(/[\\%_]/g, (c) => '\\' + c)
  const { data, error } = await createPublicClient()
    .from('public_raffles')
    .select(RAFFLE_COLUMNS)
    .eq('tenant_id', tenantId)
    .ilike('code', pattern)
    .limit(2)
  if (error) fail('la rifa', error.message)
  const rows = (data ?? []) as unknown as PublicRaffle[]
  return rows.find((r) => r.code === code) ?? rows.find((r) => r.code.toLowerCase() === code.toLowerCase()) ?? null
}

async function getPublicRaffleByIdImpl(tenantId: string, raffleId: string): Promise<PublicRaffle | null> {
  const { data, error } = await createPublicClient()
    .from('public_raffles')
    .select(RAFFLE_COLUMNS)
    .eq('tenant_id', tenantId)
    .eq('id', raffleId)
    .maybeSingle()
  if (error) fail('la rifa', error.message)
  return (data as unknown as PublicRaffle | null) ?? null
}

export type PublicWinner = Pick<PublicRaffle, 'id' | 'code' | 'title' | 'winner_ticket' | 'winner_name'> & {
  /** Imagen del ganador o, si no hay, la primera del premio. */
  image: string | null
}

/** Rifas del cliente con ganador registrado (nombre ya enmascarado en BD), la de sorteo más reciente primero. */
async function listWinnersImpl(tenantId: string): Promise<PublicWinner[]> {
  const raffles = await listPublicRaffles(tenantId)
  return raffles
    .filter((r) => r.winner_ticket)
    .map((r) => ({
      id: r.id,
      code: r.code,
      title: r.title,
      winner_ticket: r.winner_ticket,
      winner_name: r.winner_name,
      image: r.winner_image ?? r.prize_images?.[0] ?? null,
    }))
}

/** Últimos giros de la ruleta (sin datos personales). Service role: `public_roulette_draws` no es anónima. */
async function getRouletteDrawsImpl(raffleId: string): Promise<PublicDraw[]> {
  const { data, error } = await createServiceClient().rpc('public_roulette_draws', { p_raffle_id: raffleId, p_limit: 20 })
  if (error) fail('la ruleta', error.message)
  return parseDraws(data)
}

async function getPricePackagesImpl(raffleId: string): Promise<PricePackage[]> {
  const { data, error } = await createPublicClient()
    .from('public_price_packages')
    .select('qty, total')
    .eq('raffle_id', raffleId)
    .order('qty', { ascending: true })
  if (error) fail('los paquetes', error.message)
  return (data ?? []).map((p) => ({ qty: Number(p.qty), total: Number(p.total) }))
}

async function getCoversImpl(tenantId: string): Promise<{ id: string; image_url: string; raffle_id: string | null }[]> {
  const { data, error } = await createPublicClient()
    .from('public_covers')
    .select('id, image_url, raffle_id')
    .eq('tenant_id', tenantId)
    .order('sort_order', { ascending: true })
  if (error) fail('las portadas', error.message)
  return (data ?? []) as { id: string; image_url: string; raffle_id: string | null }[]
}

async function getPaymentAccountsImpl(tenantId: string): Promise<PaymentAccount[]> {
  const { data, error } = await createPublicClient()
    .from('public_payment_accounts')
    .select('id, tenant_id, type, bank, number, holder_name, clabe, account, address, note, sort_order')
    .eq('tenant_id', tenantId)
    .order('sort_order', { ascending: true })
  if (error) fail('las cuentas', error.message)
  return (data ?? []) as unknown as PaymentAccount[]
}

/**
 * Vendedores en rotación: los asignados a la rifa si hay; si no, los `in_rotation` del cliente.
 * Orden `sort_order, id` (igual que `pick_seller`). Service role: `sellers` no es público.
 */
async function getRotationSellersImpl(tenantId: string, raffleId: string | null): Promise<{ name: string; phone: string }[]> {
  const db = createServiceClient()
  type Row = { id: string; name: string; phone: string; sort_order: number }
  const byOrder = (a: Row, b: Row) => a.sort_order - b.sort_order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  if (raffleId) {
    const { data, error } = await db
      .from('raffle_sellers')
      .select('sellers!inner(id, name, phone, sort_order, tenant_id)')
      .eq('raffle_id', raffleId)
      .eq('sellers.tenant_id', tenantId)
    if (error) fail('los vendedores', error.message)
    const rows = ((data ?? []) as unknown as { sellers: Row }[]).map((x) => x.sellers).sort(byOrder)
    if (rows.length) return rows.map(({ name, phone }) => ({ name, phone }))
  }
  const { data, error } = await db
    .from('sellers')
    .select('id, name, phone, sort_order')
    .eq('tenant_id', tenantId)
    .eq('in_rotation', true)
  if (error) fail('los vendedores', error.message)
  return ((data ?? []) as Row[]).sort(byOrder).map(({ name, phone }) => ({ name, phone }))
}

/**
 * Minutos de apartado de la rifa (plazo para pagar; null = sin vencimiento). No está en la vista pública:
 * se lee con service role, filtrado por tenant.
 */
async function getReservationMinutesImpl(tenantId: string, raffleId: string): Promise<number | null> {
  const { data, error } = await createServiceClient()
    .from('raffles')
    .select('reservation_minutes')
    .eq('id', raffleId)
    .eq('tenant_id', tenantId)
    .maybeSingle()
  if (error) fail('la rifa', error.message)
  const v = (data as { reservation_minutes: number | null } | null)?.reservation_minutes
  return typeof v === 'number' ? v : null
}

export type RaffleOpenness = Pick<PublicRaffle, 'is_active' | 'date_mode' | 'draw_date'>

/** Rifa cerrada: inactiva, o con fecha de sorteo ya pasada cuando se cierra por fecha. */
export function isRaffleClosed(r: RaffleOpenness, now: Date = new Date()): boolean {
  if (!r.is_active) return true
  return r.date_mode === 'DATE' && r.draw_date !== null && new Date(r.draw_date) < now
}

/**
 * Rifa "actual" para home y encabezado: la primera abierta en el orden de `listPublicRaffles`;
 * si todas están cerradas, la primera de la lista (o null si no hay rifas).
 */
export function pickCurrentRaffle<T extends RaffleOpenness>(raffles: T[], now: Date = new Date()): T | null {
  return pickOpenRaffle(raffles, now) ?? raffles[0] ?? null
}

/** Primera rifa abierta en el orden de `listPublicRaffles`, o null si todas están cerradas (o no hay). */
export function pickOpenRaffle<T extends RaffleOpenness>(raffles: T[], now: Date = new Date()): T | null {
  return raffles.find((r) => !isRaffleClosed(r, now)) ?? null
}

// Memoización por request (React cache): Header, Footer y páginas comparten las mismas lecturas.
export const getTenantConfig = cache(getTenantConfigImpl)
export const listPublicRaffles = cache(listPublicRafflesImpl)
export const listWinners = cache(listWinnersImpl)
export const getPublicRaffleByCode = cache(getPublicRaffleByCodeImpl)
export const getPublicRaffleById = cache(getPublicRaffleByIdImpl)
export const getRouletteDraws = cache(getRouletteDrawsImpl)
export const getPricePackages = cache(getPricePackagesImpl)
export const getCovers = cache(getCoversImpl)
export const getPaymentAccounts = cache(getPaymentAccountsImpl)
export const getRotationSellers = cache(getRotationSellersImpl)
export const getReservationMinutes = cache(getReservationMinutesImpl)
