export function pickSeller<T>(sellers: T[], at: Date): T | null {
  if (sellers.length === 0) return null
  return sellers[at.getUTCMinutes() % sellers.length]
}
