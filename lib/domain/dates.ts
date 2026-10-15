const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

export const DEFAULT_TIME_ZONE = 'America/Mexico_City'

const ZONE_LABELS: Record<string, string> = {
  'America/Chihuahua': 'hora Chihuahua',
  'America/Mexico_City': 'hora CDMX',
  'America/Hermosillo': 'hora Sonora',
  'America/Mazatlan': 'hora Sinaloa',
  'America/Monterrey': 'hora Nuevo León',
  'America/Guadalajara': 'hora Jalisco',
}

/** Alias que no son zonas IANA válidas: se calcula con la zona real y se conserva la etiqueta. */
const ZONE_ALIASES: Record<string, string> = {
  'America/Guadalajara': DEFAULT_TIME_ZONE,
}

/** true si `Intl.DateTimeFormat` acepta la zona (o es un alias conocido como Guadalajara). */
export function isSupportedTimeZone(timeZone: string): boolean {
  if (timeZone in ZONE_ALIASES) return true
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return true
  } catch {
    return false
  }
}

/** Zona efectiva + etiqueta. Zonas inválidas caen a CDMX sin etiqueta. */
function resolveZone(timeZone: string): { zone: string; label: string | undefined } {
  const alias = ZONE_ALIASES[timeZone]
  if (alias) return { zone: alias, label: ZONE_LABELS[timeZone] }
  if (isSupportedTimeZone(timeZone)) return { zone: timeZone, label: ZONE_LABELS[timeZone] }
  return { zone: DEFAULT_TIME_ZONE, label: undefined }
}

/** Fecha de apartado en español; nunca lanza (zona inválida → CDMX sin etiqueta). */
export function formatReservedAt(d: Date, timeZone: string): string {
  const { zone, label } = resolveZone(timeZone)
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
  }).formatToParts(d)
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value)
  const hour24 = get('hour') % 24
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12
  const minute = String(get('minute')).padStart(2, '0')
  const base = `${get('day')} de ${MONTHS[get('month') - 1]} de ${get('year')}, ${hour12}:${minute} ${hour24 < 12 ? 'am' : 'pm'}`
  return label ? `${base} (${label})` : base
}
