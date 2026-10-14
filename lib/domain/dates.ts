const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

const ZONE_LABELS: Record<string, string> = {
  'America/Chihuahua': 'hora Chihuahua',
  'America/Mexico_City': 'hora CDMX',
  'America/Hermosillo': 'hora Sonora',
  'America/Mazatlan': 'hora Sinaloa',
  'America/Monterrey': 'hora Nuevo León',
  'America/Guadalajara': 'hora Jalisco',
}

export function formatReservedAt(d: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
  }).formatToParts(d)
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value)
  const hour24 = get('hour') % 24
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12
  const minute = String(get('minute')).padStart(2, '0')
  const base = `${get('day')} de ${MONTHS[get('month') - 1]} de ${get('year')}, ${hour12}:${minute} ${hour24 < 12 ? 'am' : 'pm'}`
  const label = ZONE_LABELS[timeZone]
  return label ? `${base} (${label})` : base
}
