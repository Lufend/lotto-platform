/**
 * Exportación por tramos en paralelo con salida en orden (puro: sin Supabase, probado en unit).
 *
 * La rifa se parte en tramos contiguos de números (`exportSegments`); cada tramo se recorre por llave
 * (number, sign) en páginas. Hasta `concurrency` tramos se descargan a la vez, pero el flujo emite siempre el
 * tramo más antiguo primero: el CSV sale en el mismo orden que con un solo recorrido. Memoria acotada: solo
 * se acumulan los tramos en vuelo (≈ `rowsPerSegment` filas cada uno).
 */

export type ExportCursor = { number: number; sign: number }
/** Tramo `[from, before)` de números. */
export type ExportSegment = { from: number; before: number }

/** Signo máximo (check de `tickets.sign`): `(from - 1, MAX_SIGN)` como cursor = "desde `from`". */
const MAX_SIGN = 12

/**
 * Tramos de `[startFrom, startFrom + total)` con ≈ `rowsPerSegment` boletos cada uno como máximo
 * (`rowsPerNumber` = 12 en rifas con signo: cada número tiene un boleto por signo).
 */
export function exportSegments(startFrom: number, total: number, rowsPerNumber: number, rowsPerSegment = 25_000): ExportSegment[] {
  const size = Math.max(1, Math.floor(rowsPerSegment / Math.max(1, rowsPerNumber)))
  const end = startFrom + total
  const out: ExportSegment[] = []
  for (let a = startFrom; a < end; a += size) out.push({ from: a, before: Math.min(a + size, end) })
  return out
}

/** Cursor inicial de un tramo: el primero estrictamente después es el número `from` (cualquier signo). */
export function segmentStart(seg: ExportSegment): ExportCursor {
  return { number: seg.from - 1, sign: MAX_SIGN }
}

type Options<T extends ExportCursor> = {
  segments: ExportSegment[]
  /** Página de hasta `pageSize` filas del tramo después de `after`, en orden (number, sign). */
  fetchPage: (seg: ExportSegment, after: ExportCursor) => Promise<T[]>
  pageSize: number
  concurrency: number
  /** Texto a emitir por cada página (filas CSV). */
  format: (rows: T[]) => string
  /** Texto inicial (BOM + cabecera). */
  head: string
  /** Primera página del primer tramo, ya leída (la ruta la pide antes de responder para dar un 500 limpio). */
  firstPage?: T[]
  onError?: (err: unknown) => void
}

class SegmentJob<T extends ExportCursor> {
  chunks: string[] = []
  done = false
  error: unknown = null
  private wake: (() => void) | null = null

  constructor(
    seg: ExportSegment,
    o: Options<T>,
    cancelled: () => boolean,
    first: T[] | undefined,
  ) {
    void this.run(seg, o, cancelled, first).then(
      () => this.finish(null),
      (err) => this.finish(err ?? new Error('export')),
    )
  }

  private async run(seg: ExportSegment, o: Options<T>, cancelled: () => boolean, first: T[] | undefined) {
    let after = segmentStart(seg)
    let page = first ?? (await o.fetchPage(seg, after))
    for (;;) {
      if (cancelled()) return
      if (page.length) {
        this.chunks.push(o.format(page))
        const last = page[page.length - 1]
        after = { number: last.number, sign: last.sign }
        this.notify()
      }
      if (page.length < o.pageSize) return
      page = await o.fetchPage(seg, after)
    }
  }

  private finish(err: unknown) {
    this.error = err
    this.done = true
    this.notify()
  }

  private notify() {
    const w = this.wake
    this.wake = null
    w?.()
  }

  /** Resuelve cuando hay texto que emitir o el tramo terminó. */
  ready(): Promise<void> {
    if (this.chunks.length || this.done) return Promise.resolve()
    return new Promise((resolve) => (this.wake = resolve))
  }
}

/** Flujo de bytes: `head` y luego cada tramo en orden. Un error en cualquier tramo corta el flujo. */
export function orderedExportStream<T extends ExportCursor>(o: Options<T>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  const jobs: SegmentJob<T>[] = []
  let next = 0
  let cancelled = false
  const isCancelled = () => cancelled
  const fill = () => {
    while (jobs.length < Math.max(1, o.concurrency) && next < o.segments.length) {
      const first = next === 0 ? o.firstPage : undefined
      jobs.push(new SegmentJob(o.segments[next], o, isCancelled, first))
      next++
    }
  }

  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(o.head))
      fill()
    },
    async pull(controller) {
      for (;;) {
        const job = jobs[0]
        if (!job) {
          controller.close()
          return
        }
        await job.ready()
        if (job.chunks.length) {
          controller.enqueue(encoder.encode(job.chunks.splice(0).join('')))
          return
        }
        if (job.error) {
          cancelled = true
          o.onError?.(job.error)
          controller.error(job.error)
          return
        }
        jobs.shift()
        fill()
      }
    },
    cancel() {
      cancelled = true
    },
  })
}
