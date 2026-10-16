/** Formato puro del tablero de Inicio (sin acceso a datos). */

export const SOURCE_LABEL: Record<string, string> = {
  t: 'TikTok',
  f: 'Facebook',
  n: 'Instagram',
  v: 'Otro',
}

/** Etiqueta del origen de un apartado; `null` = entró directo al sitio. */
export function sourceLabel(source: string | null): string {
  return source === null ? 'Directo' : (SOURCE_LABEL[source] ?? 'Otro')
}

/**
 * Cuenta regresiva al sorteo, relativa a `now`:
 * "Faltan 3 días 4 h", "Faltan 5 h 20 min" (< 1 día), "Sorteo vencido", "Sin fecha".
 */
export function countdownText(
  raffle: { date_mode: 'DATE' | 'SOLD_OUT'; draw_date: string | null },
  now: Date = new Date(),
): string {
  if (raffle.date_mode === 'SOLD_OUT' || !raffle.draw_date) return 'Sin fecha'
  const draw = new Date(raffle.draw_date).getTime()
  if (Number.isNaN(draw)) return 'Sin fecha'
  const ms = draw - now.getTime()
  if (ms <= 0) return 'Sorteo vencido'
  const totalMin = Math.floor(ms / 60_000)
  const days = Math.floor(totalMin / 1440)
  const hours = Math.floor((totalMin % 1440) / 60)
  const mins = totalMin % 60
  if (days >= 1) return `Faltan ${days} ${days === 1 ? 'día' : 'días'} ${hours} h`
  return `Faltan ${hours} h ${mins} min`
}

/** Porcentaje entero 0–100 de `part` sobre `total` (0 si no hay total). */
export function percent(part: number, total: number): number {
  if (!total || total <= 0) return 0
  return Math.max(0, Math.min(100, Math.round((part / total) * 100)))
}
