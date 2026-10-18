/**
 * Espera antes del reintento número `attempt` (0 = el primero) tras un 429 de la API pública: exponencial con
 * jitter "igual" (mitad fija + mitad aleatoria). Tope = min(maxMs, baseMs · 2^attempt); la espera cae en
 * [tope/2, tope]. La mitad fija evita reintentos casi inmediatos (el jitter completo puede dar ~0 ms) y la
 * aleatoria reparte en el tiempo a los visitantes que recibieron el 429 a la vez (misma IP de CGNAT o Wi-Fi).
 */
export function backoffDelay(attempt: number, baseMs: number, maxMs: number, random: () => number = Math.random): number {
  const n = Number.isFinite(attempt) ? Math.min(Math.max(0, Math.floor(attempt)), 30) : 0
  const cap = Math.min(maxMs, baseMs * 2 ** n)
  const r = Math.min(Math.max(random(), 0), 1)
  return Math.round(cap / 2 + (cap / 2) * r)
}
