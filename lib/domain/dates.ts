const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

export const DEFAULT_TIME_ZONE = 'America/Mexico_City'

const ZONE_LABELS: Record<string, string> = {
  'America/Mexico_City': 'hora CDMX',
  'America/Monterrey': 'hora Nuevo León',
  'America/Chihuahua': 'hora Chihuahua',
  'America/Hermosillo': 'hora Sonora',
  'America/Mazatlan': 'hora Sinaloa',
  'America/Tijuana': 'hora Baja California',
  'America/Cancun': 'hora Quintana Roo',
}

/** Etiqueta "hora …" de una zona conocida; `Object.hasOwn` evita claves del prototipo ('constructor'). */
function knownLabel(timeZone: string): string | undefined {
  return Object.hasOwn(ZONE_LABELS, timeZone) ? ZONE_LABELS[timeZone] : undefined
}

/** Zonas ya validadas (acotado: solo nombres IANA válidos entran). */
const SUPPORTED_ZONES = new Set<string>()

/** true si `Intl.DateTimeFormat` acepta la zona. */
export function isSupportedTimeZone(timeZone: string): boolean {
  if (typeof timeZone !== 'string' || timeZone === '') return false
  if (SUPPORTED_ZONES.has(timeZone)) return true
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    SUPPORTED_ZONES.add(timeZone)
    return true
  } catch {
    return false
  }
}

/** Zona efectiva + etiqueta. Zonas inválidas (p. ej. 'America/Guadalajara' guardada antes) caen a CDMX sin etiqueta. */
function resolveZone(timeZone: string): { zone: string; label: string | undefined } {
  if (isSupportedTimeZone(timeZone)) return { zone: timeZone, label: knownLabel(timeZone) }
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

/**
 * Formateador por zona (ya resuelta, por tanto válida y acotada). Crear un `Intl.DateTimeFormat` cuesta
 * decenas de µs: la exportación CSV formatea dos fechas por boleto (100 000 boletos → 200 000 fechas).
 */
const PARTS_FORMATTERS = new Map<string, Intl.DateTimeFormat>()

function partsFormatter(zone: string): Intl.DateTimeFormat {
  let f = PARTS_FORMATTERS.get(zone)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23',
    })
    PARTS_FORMATTERS.set(zone, f)
  }
  return f
}

/** Partes de fecha/hora de `d` en la zona `zone` (ya resuelta). */
function zonedParts(d: Date, zone: string) {
  const parts = partsFormatter(zone).formatToParts(d)
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value)
  return { y: get('year'), mo: get('month'), d: get('day'), h: get('hour') % 24, mi: get('minute'), s: get('second') }
}

/** Desfase (ms) de la zona respecto a UTC en el instante `t` (p. ej. CDMX → -6 h). */
function zoneOffsetMs(t: number, zone: string): number {
  const p = zonedParts(new Date(t), zone)
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(t / 1000) * 1000
}

const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/

/**
 * Valor de `<input type="datetime-local">` ("YYYY-MM-DDTHH:mm") interpretado como hora local de
 * `timeZone` → ISO UTC. Vacío o inválido → null. En un hueco de horario de verano se toma el
 * desfase previo al cambio (la hora "salta" hacia adelante).
 */
export function zonedLocalToUtcIso(local: string, timeZone: string): string | null {
  const m = LOCAL_RE.exec(local.trim())
  if (!m) return null
  const [y, mo, d, h, mi] = m.slice(1).map(Number)
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null
  const asUtc = Date.UTC(y, mo - 1, d, h, mi)
  const check = new Date(asUtc)
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null
  const { zone } = resolveZone(timeZone)
  const first = asUtc - zoneOffsetMs(asUtc, zone)
  const second = asUtc - zoneOffsetMs(first, zone)
  return new Date(second).toISOString()
}

/** ISO (UTC) → "YYYY-MM-DDTHH:mm" en la hora local de `timeZone` (para `datetime-local`). null/inválido → ''. */
export function utcToZonedLocal(iso: string | null | undefined, timeZone: string): string {
  if (!iso) return ''
  const t = new Date(iso)
  if (Number.isNaN(t.getTime())) return ''
  const p = zonedParts(t, resolveZone(timeZone).zone)
  const pad = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${pad(p.y, 4)}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`
}

/** Etiqueta corta de la zona para el panel ("hora CDMX"); sin etiqueta conocida, el nombre IANA. */
export function zoneLabel(timeZone: string): string {
  return knownLabel(timeZone) ?? resolveZone(timeZone).zone
}
