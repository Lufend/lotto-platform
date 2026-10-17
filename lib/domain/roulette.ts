/** Ruleta pública: lógica pura (cliente y servidor). El resultado siempre lo decide el servidor. */

export type PublicDraw = { number: number; sign: number; holder_masked: string; created_at: string }

/** Valida la respuesta de `/api/raffles/[id]/roulette` (o de `public_roulette_draws`); descarta filas raras. */
export function parseDraws(json: unknown): PublicDraw[] {
  const list = Array.isArray(json) ? json : []
  return list.flatMap((d): PublicDraw[] => {
    if (typeof d !== 'object' || d === null) return []
    const { number, sign, holder_masked, created_at } = d as Record<string, unknown>
    if (!Number.isInteger(number) || !Number.isInteger(sign) || typeof created_at !== 'string') return []
    return [{ number: number as number, sign: sign as number, holder_masked: typeof holder_masked === 'string' ? holder_masked : '', created_at }]
  })
}

/** Identidad de un giro (la lista no trae id): momento + número + signo. */
export function drawKey(d: PublicDraw): string {
  return `${d.created_at}|${d.sign}|${d.number}`
}

/**
 * Giro nuevo a animar: el más reciente si difiere del último visto y no es más antiguo que él. Con `seenKey`
 * null (primera carga) no se anima nada: se muestra el último giro tal cual. Si se borra el último giro, el más
 * reciente pasa a ser uno anterior (`created_at` menor): no es nuevo y no se vuelve a animar.
 */
export function newestUnseen(draws: PublicDraw[], seenKey: string | null): PublicDraw | null {
  const latest = draws[0]
  if (!latest || seenKey === null) return null
  if (drawKey(latest) === seenKey) return null
  const seenAt = Date.parse(seenKey.split('|')[0])
  const latestAt = Date.parse(latest.created_at)
  if (!Number.isNaN(seenAt) && !Number.isNaN(latestAt) && latestAt < seenAt) return null
  return latest
}

/** Texto del banner de ganador: "GANADOR: 01234 — JUA*** PÉR***" (sin nombre → solo el número). */
export function winnerBannerText(ticket: string, name: string | null): string {
  const n = (name ?? '').trim()
  return n ? `GANADOR: ${ticket} — ${n}` : `GANADOR: ${ticket}`
}
