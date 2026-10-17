/** Reporte por fila de la importación CSV de boletos (puro: servidor y cliente). */

/** Teléfonos (grupos) que se apartan a la vez en un bloque de la importación. */
export const IMPORT_CONCURRENCY = 4

export const TAKEN_REASON = 'Número ocupado: no se reemplaza.'
export const NOT_RESERVED_REASON = 'No se apartó.'

/** Fila que no quedó como se pidió: línea del archivo, número (y signo) y motivo. */
export type ImportFailure = {
  line: number
  number: number
  sign: number
  /** `taken` = el número ya estaba ocupado (no se reemplaza); `error` = cualquier otro motivo. */
  kind: 'taken' | 'error'
  reason: string
}

export type ImportSummary = {
  reserved: number
  paid: number
  failures: ImportFailure[]
}

export const emptySummary = (): ImportSummary => ({ reserved: 0, paid: 0, failures: [] })

/** Suma `b` en `a` (en sitio) y devuelve `a`. */
export function mergeSummary(a: ImportSummary, b: ImportSummary): ImportSummary {
  a.reserved += b.reserved
  a.paid += b.paid
  a.failures.push(...b.failures)
  return a
}

/** Fallos ordenados por línea del archivo. */
export const sortFailures = (f: ImportFailure[]) => [...f].sort((x, y) => x.line - y.line || x.number - y.number)

type Row = { line: number; number: number; sign: number }

/** Todas las filas de `rows` fallaron por `reason`. */
export function failRows(rows: readonly Row[], reason: string, kind: ImportFailure['kind'] = 'error'): ImportFailure[] {
  return rows.map((r) => ({ line: r.line, number: r.number, sign: r.sign, kind, reason }))
}

/**
 * Resultado de un apartado (`ok` / `rejected` de `admin_manual_reserve`) por fila: las que quedaron apartadas y
 * un fallo por cada una que no (ocupada → `taken`; ausente en ambas listas → `error`).
 */
export function classifyReserve<R extends Row>(
  rows: readonly R[],
  res: { ok: readonly number[]; rejected: readonly number[] },
): { reserved: R[]; failures: ImportFailure[] } {
  const ok = new Set(res.ok)
  const rejected = new Set(res.rejected)
  const reserved: R[] = []
  const failures: ImportFailure[] = []
  for (const r of rows) {
    if (ok.has(r.number)) reserved.push(r)
    else if (rejected.has(r.number)) failures.push(...failRows([r], TAKEN_REASON, 'taken'))
    else failures.push(...failRows([r], NOT_RESERVED_REASON))
  }
  return { reserved, failures }
}

/**
 * `fn` sobre cada elemento con a lo más `limit` en curso; resultados en el orden de `items`. Si `fn` lanza, no se
 * empieza ningún elemento nuevo, se espera a que terminen los que están en curso (no quedan trabajos sueltos) y se
 * relanza el primer error.
 */
export async function mapLimit<T, U>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<U>): Promise<U[]> {
  const out = new Array<U>(items.length)
  let next = 0
  let failed: { error: unknown } | null = null
  const worker = async () => {
    while (!failed && next < items.length) {
      const i = next++
      try {
        out[i] = await fn(items[i], i)
      } catch (error) {
        failed ??= { error }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker))
  if (failed) throw (failed as { error: unknown }).error
  return out
}
