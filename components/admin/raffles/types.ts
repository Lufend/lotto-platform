import type { RaffleField, RaffleInput } from '@/lib/admin/schemas'

export type FieldErrors = Partial<Record<RaffleField, string>>

/** Props comunes de cada pestaña del editor. */
export type TabProps = {
  form: RaffleInput
  set: <K extends RaffleField>(key: K, value: RaffleInput[K]) => void
  /** Actualiza un campo a partir de su valor vigente (para resultados asíncronos). */
  update: <K extends RaffleField>(key: K, fn: (prev: RaffleInput[K]) => RaffleInput[K]) => void
  errors: FieldErrors
  touch: (key: RaffleField) => void
  /** La rifa ya tiene boletos: los campos de forma no se pueden cambiar. */
  locked: boolean
}

export type Tab = 'general' | 'premio' | 'precios' | 'oportunidades' | 'opciones'

export const TAB_LABELS: Record<Tab, string> = {
  general: 'General',
  premio: 'Premio',
  precios: 'Precios',
  oportunidades: 'Oportunidades',
  opciones: 'Opciones',
}

/** Pestaña donde vive cada campo (para saltar al primer error). */
export const FIELD_TAB: Record<RaffleField, Tab> = {
  id: 'general',
  code: 'general',
  name: 'general',
  title: 'general',
  total_tickets: 'general',
  digits: 'general',
  start_from: 'general',
  draw_date: 'general',
  date_mode: 'general',
  is_active: 'general',
  is_ready_for_sale: 'general',
  prize_images: 'premio',
  ticket_prize_image: 'premio',
  prize_html: 'premio',
  packages: 'precios',
  opportunity_type: 'oportunidades',
  opportunity_offsets: 'oportunidades',
  is_sign: 'opciones',
  is_free: 'opciones',
  free_redirect_whatsapp: 'opciones',
  reservation_minutes: 'opciones',
  show_taken: 'opciones',
  max_per_reservation: 'opciones',
  reserved_ticket_message: 'opciones',
  extra_message: 'opciones',
  reminder_1: 'opciones',
  reminder_2: 'opciones',
  seller_ids: 'opciones',
}
