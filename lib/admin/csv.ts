/**
 * CSV de boletos del panel (puro: servidor y cliente).
 * - Exportación: RFC 4180 (comillas dobles, `""` para escapar, CRLF). Se entrecomilla cualquier campo con
 *   `,` `;` `"`, saltos de línea o espacios en los extremos, así el archivo se abre bien también en un Excel
 *   configurado con `;` como separador. La ruta antepone el BOM UTF-8 (`CSV_BOM`) para que Excel lea acentos.
 * - Los textos libres que empiezan con `= + - @` (fórmulas) llevan un apóstrofo delante; la importación lo quita.
 * - Importación: acepta `,` o `;` (se detecta en la cabecera), BOM opcional y cualquier orden de columnas.
 */
import { formatNumber } from '@/lib/domain/opportunities'
import { normalizePhone } from '@/lib/domain/phone'
import { SIGNS, signName } from '@/lib/domain/signs'
import { DEFAULT_TIME_ZONE, utcToZonedLocal } from '@/lib/domain/dates'
import { sourceLabel } from '@/lib/admin/dashboard-format'
import { STATUS_LABEL, type TicketItem } from '@/lib/admin/ticket-list'

export const CSV_BOM = '﻿'

export const CSV_HEADER = [
  'numero', 'signo', 'estado', 'nombre', 'apellido', 'telefono', 'estado_mx', 'vendedor', 'origen', 'folio',
  'apartado', 'pagado', 'comentario',
] as const

/** Columnas que entiende la importación (el resto se ignora, p. ej. un archivo exportado completo). */
export const IMPORT_COLUMNS = ['numero', 'signo', 'telefono', 'nombre', 'apellido', 'estado_mx', 'pagado'] as const
export const IMPORT_REQUIRED = ['numero', 'telefono', 'nombre'] as const
export const IMPORT_MAX_ROWS = 5000

const FORMULA = /^[=+\-@\t\r]/

/** Texto libre seguro para hojas de cálculo (evita que se interprete como fórmula). */
function safeText(s: string | null | undefined): string {
  const v = s ?? ''
  return FORMULA.test(v) ? `'${v}` : v
}

/** Campo RFC 4180: entre comillas si hace falta, con `"` duplicadas. */
export function csvField(value: string): string {
  return /[",;\r\n]/.test(value) || value !== value.trim() ? `"${value.replace(/"/g, '""')}"` : value
}

const line = (fields: string[]) => fields.map(csvField).join(',') + '\r\n'

/** Fecha `YYYY-MM-DD HH:mm` en la zona del cliente; vacío si no hay. */
function dateText(iso: string | null, timeZone: string): string {
  return iso ? utcToZonedLocal(iso, timeZone).replace('T', ' ') : ''
}

export function csvHeaderLine(): string {
  return line([...CSV_HEADER])
}

/** Filas CSV (sin cabecera) de boletos de `admin_list_tickets`. */
export function toCsvRows(items: readonly TicketItem[], digits: number, timeZone: string = DEFAULT_TIME_ZONE): string {
  return items
    .map((t) =>
      line([
        formatNumber(t.number, digits),
        signName(t.sign) ?? '',
        STATUS_LABEL[t.status] ?? t.status,
        safeText(t.name),
        safeText(t.last_name),
        t.phone ?? '',
        safeText(t.state),
        safeText(t.seller_name),
        sourceLabel(t.source),
        safeText(t.folio),
        dateText(t.reserved_at, timeZone),
        dateText(t.paid_at, timeZone),
        safeText(t.admin_comment),
      ]),
    )
    .join('')
}

/** CSV completo: cabecera + filas (sin BOM). Números con ceros a la izquierda según `digits`. */
export function toCsv(items: readonly TicketItem[], digits: number, timeZone: string = DEFAULT_TIME_ZONE): string {
  return csvHeaderLine() + toCsvRows(items, digits, timeZone)
}

// Importación -----------------------------------------------------------------------------------

export type ImportRow = {
  /** Línea del archivo donde empieza la fila (la cabecera es la 1). */
  line: number
  number: number
  sign: number
  phone: string
  name: string
  last_name: string
  state: string
  paid: boolean
}

export type ImportError = { line: number; message: string }

export type ImportRaffle = { start_from: number; total_tickets: number; is_sign: boolean }

type CsvRecord = { line: number; fields: string[] }

/** Registros RFC 4180 con la línea donde empieza cada uno. Comillas sin cerrar → error. */
function parseRecords(text: string, delimiter: string): { records: CsvRecord[]; error: ImportError | null } {
  const records: CsvRecord[] = []
  let fields: string[] = []
  let field = ''
  let inQuotes = false
  let lineNo = 1
  let recordLine = 1
  let quotedLine = 1
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else inQuotes = false
      } else {
        if (c === '\n') lineNo++
        field += c
      }
      continue
    }
    if (c === '"' && field.trim() === '') {
      field = ''
      inQuotes = true
      quotedLine = lineNo
    } else if (c === delimiter) {
      fields.push(field)
      field = ''
    } else if (c === '\r' || c === '\n') {
      if (c === '\r' && text[i + 1] === '\n') i++
      fields.push(field)
      records.push({ line: recordLine, fields })
      fields = []
      field = ''
      lineNo++
      recordLine = lineNo
    } else {
      field += c
    }
  }
  if (inQuotes) return { records, error: { line: quotedLine, message: 'Comillas sin cerrar.' } }
  if (field !== '' || fields.length > 0) {
    fields.push(field)
    records.push({ line: recordLine, fields })
  }
  return { records, error: null }
}

/** Minúsculas/mayúsculas aparte: sin acentos ni espacios extremos. */
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').trim()

/** Quita el apóstrofo que la exportación pone delante de textos tipo fórmula. */
const unguard = (s: string) => (/^'[=+\-@\t\r]/.test(s) ? s.slice(1) : s)

const SIGN_BY_NAME = new Map(SIGNS.map((s, i) => [fold(s).toLowerCase(), i + 1]))
const TRUE_VALUES = new Set(['si', '1', 'true', 'x'])
const FALSE_VALUES = new Set(['', 'no', '0', 'false'])

function parseSign(raw: string): number | null {
  const v = fold(raw).toLowerCase()
  if (v === '' || v === '0') return 0
  if (/^\d{1,2}$/.test(v)) {
    const n = Number(v)
    return n >= 1 && n <= 12 ? n : null
  }
  return SIGN_BY_NAME.get(v) ?? null
}

function parsePaid(raw: string): boolean | null {
  const v = fold(raw).toLowerCase()
  if (TRUE_VALUES.has(v)) return true
  if (FALSE_VALUES.has(v)) return false
  // Archivo exportado: la columna `pagado` trae la fecha de pago.
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) return true
  return null
}

/**
 * Lee un CSV de importación. Columnas: `numero`, `telefono`, `nombre` (obligatorias) y `signo`, `apellido`,
 * `estado_mx`, `pagado` (si/no/1/0/true/false; una fecha cuenta como pagado). Con `raffle` valida además el
 * rango y el signo. Las filas con error no se devuelven; vacías se ignoran; números repetidos → error.
 */
export function parseImportCsv(text: string, raffle?: ImportRaffle): { rows: ImportRow[]; errors: ImportError[] } {
  const src = text.startsWith(CSV_BOM) ? text.slice(1) : text
  const firstLine = src.split(/\r?\n/, 1)[0] ?? ''
  const delimiter = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ','
  const { records, error } = parseRecords(src, delimiter)
  const errors: ImportError[] = error ? [error] : []
  const rows: ImportRow[] = []

  const nonEmpty = records.filter((r) => r.fields.some((f) => f.trim() !== ''))
  const header = nonEmpty.shift()
  if (!header) return { rows, errors: [{ line: 1, message: 'El archivo está vacío.' }] }

  const col = new Map<string, number>()
  header.fields.forEach((h, i) => {
    const key = fold(h).toLowerCase()
    if (key && !col.has(key)) col.set(key, i)
  })
  const missing = IMPORT_REQUIRED.filter((c) => !col.has(c))
  if (missing.length) {
    return { rows, errors: [{ line: header.line, message: `Faltan columnas: ${missing.join(', ')}.` }] }
  }
  if (nonEmpty.length > IMPORT_MAX_ROWS) {
    return { rows, errors: [{ line: header.line, message: `Máximo ${IMPORT_MAX_ROWS} filas por archivo.` }] }
  }

  const get = (r: CsvRecord, name: string) => {
    const i = col.get(name)
    return i === undefined ? '' : unguard((r.fields[i] ?? '').trim())
  }
  const seen = new Set<string>()
  const last = raffle ? raffle.start_from + raffle.total_tickets - 1 : 0

  for (const r of nonEmpty) {
    const fail = (message: string) => errors.push({ line: r.line, message })
    const numRaw = get(r, 'numero')
    if (!/^\d{1,9}$/.test(numRaw)) {
      fail(numRaw ? `Número inválido: «${numRaw.slice(0, 20)}».` : 'Falta el número.')
      continue
    }
    const number = Number(numRaw)
    const sign = parseSign(get(r, 'signo'))
    if (sign === null) {
      fail('Signo inválido.')
      continue
    }
    const phone = normalizePhone(get(r, 'telefono'))
    if (!phone) {
      fail('Teléfono inválido (10 dígitos).')
      continue
    }
    const name = get(r, 'nombre')
    const lastName = get(r, 'apellido')
    const state = fold(get(r, 'estado_mx')).toLocaleUpperCase('es-MX')
    if (!name) {
      fail('Falta el nombre.')
      continue
    }
    if (name.length > 100 || lastName.length > 100 || state.length > 100) {
      fail('Texto demasiado largo (máx 100 caracteres).')
      continue
    }
    const paid = parsePaid(get(r, 'pagado'))
    if (paid === null) {
      fail('Valor de «pagado» inválido (usa si o no).')
      continue
    }
    if (raffle) {
      if (number < raffle.start_from || number > last) {
        fail(`Número ${number} fuera de rango (${raffle.start_from}–${last}).`)
        continue
      }
      if (raffle.is_sign && sign === 0) {
        fail('Falta el signo (la rifa es por signo).')
        continue
      }
      if (!raffle.is_sign && sign !== 0) {
        fail('Esta rifa no usa signo.')
        continue
      }
    }
    const key = `${sign}:${number}`
    if (seen.has(key)) {
      fail(`Número ${number} repetido en el archivo.`)
      continue
    }
    seen.add(key)
    rows.push({ line: r.line, number, sign, phone, name, last_name: lastName, state, paid })
  }
  return { rows, errors }
}
