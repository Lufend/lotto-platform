/** Estado de una rifa en la lista del panel (puro). */

export type RaffleStatus = 'Activa' | 'Cerrada' | 'Oculta'

type StatusInput = {
  is_active: boolean
  is_ready_for_sale: boolean
  date_mode: 'DATE' | 'SOLD_OUT'
  draw_date: string | null
}

/**
 * Oculta: no está a la venta (no aparece en el sitio). Cerrada: inactiva o con la fecha de sorteo
 * vencida cuando cierra por fecha (misma regla que `isRaffleClosed`). Si no, Activa.
 */
export function raffleStatus(r: StatusInput, now: Date = new Date()): RaffleStatus {
  if (!r.is_ready_for_sale) return 'Oculta'
  if (!r.is_active) return 'Cerrada'
  if (r.date_mode === 'DATE' && r.draw_date !== null && new Date(r.draw_date) < now) return 'Cerrada'
  return 'Activa'
}
