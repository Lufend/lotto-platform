import { describe, expect, test } from 'vitest'
import { exportSegments, orderedExportStream, segmentStart, type ExportCursor, type ExportSegment } from './export-stream'

type Row = ExportCursor

async function readAll(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader()
  const dec = new TextDecoder()
  let out = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return out
    out += dec.decode(value)
  }
}

/** Boletos `taken` (number, sign) servidos por llave como admin_export_tickets, con demora aleatoria. */
function fakeFetch(taken: Row[], calls: ExportSegment[] = []) {
  const sorted = [...taken].sort((a, b) => a.number - b.number || a.sign - b.sign)
  return (pageSize: number) => async (seg: ExportSegment, after: ExportCursor): Promise<Row[]> => {
    calls.push(seg)
    await new Promise((r) => setTimeout(r, Math.random() * 5))
    return sorted
      .filter(
        (t) =>
          (t.number > after.number || (t.number === after.number && t.sign > after.sign)) &&
          (seg.before === null || t.number < seg.before),
      )
      .slice(0, pageSize)
  }
}

describe('exportSegments', () => {
  test('cortes cada `size` números dentro del rango; primer tramo abierto abajo y último arriba', () => {
    expect(exportSegments(1, 10, 1, 4)).toEqual([
      { from: null, before: 5 },
      { from: 5, before: 9 },
      { from: 9, before: null },
    ])
    // Con signo: 12 boletos por número → tramos de floor(25 000 / 12) números.
    const segs = exportSegments(0, 1_000_000, 12)
    expect(segs[0]).toEqual({ from: null, before: 2083 })
    expect(segs[1]).toEqual({ from: 2083, before: 4166 })
    expect(segs[segs.length - 1].before).toBeNull()
    expect(exportSegments(5, 3, 1)).toEqual([{ from: null, before: null }])
  })

  test('total 0 (o negativo): un solo tramo abierto, nunca una lista vacía', () => {
    expect(exportSegments(1, 0, 1)).toEqual([{ from: null, before: null }])
    expect(exportSegments(1, -5, 1)).toEqual([{ from: null, before: null }])
  })

  test('segmentStart: sin cota → (-1, -1); con `from` → el siguiente es `from` con cualquier signo', () => {
    expect(segmentStart({ from: null, before: 10 })).toEqual({ number: -1, sign: -1 })
    expect(segmentStart({ from: 0, before: 10 })).toEqual({ number: -1, sign: 12 })
    expect(segmentStart({ from: 7, before: null })).toEqual({ number: 6, sign: 12 })
  })
})

describe('orderedExportStream', () => {
  test('emite cabecera y todos los boletos en orden aunque los tramos se descarguen en paralelo', async () => {
    const taken: Row[] = []
    for (let n = 1; n <= 500; n++) if (n % 3 !== 0) taken.push({ number: n, sign: n % 7 === 0 ? 2 : 0 }, ...(n % 7 === 0 ? [{ number: n, sign: 1 }] : []))
    const calls: ExportSegment[] = []
    const fetchPage = fakeFetch(taken, calls)(7)
    const csv = await readAll(
      orderedExportStream({
        segments: exportSegments(1, 500, 1, 40),
        fetchPage,
        pageSize: 7,
        concurrency: 4,
        head: 'H\n',
        format: (rows) => rows.map((r) => `${r.number}:${r.sign}\n`).join(''),
      }),
    )
    const expected = [...taken].sort((a, b) => a.number - b.number || a.sign - b.sign).map((r) => `${r.number}:${r.sign}\n`)
    expect(csv).toBe('H\n' + expected.join(''))
    expect(new Set(calls.map((c) => c.from)).size).toBe(13)
  })

  test('boletos fuera del rango de la rifa (abajo de start_from y arriba del final) también salen, en orden', async () => {
    // Rifa 100–199 (start_from 100, total 100) con boletos 0, 5 y 99 abajo y 200, 950 arriba (rango cambiado con
    // boletos vendidos); tramos de 30 números.
    const inside = Array.from({ length: 100 }, (_, i) => ({ number: 100 + i, sign: 0 })).filter((t) => t.number % 4 === 0)
    const taken: Row[] = [{ number: 0, sign: 0 }, { number: 5, sign: 3 }, { number: 99, sign: 0 }, ...inside, { number: 200, sign: 0 }, { number: 950, sign: 1 }]
    const csv = await readAll(
      orderedExportStream({
        segments: exportSegments(100, 100, 1, 30),
        fetchPage: fakeFetch(taken)(4),
        pageSize: 4,
        concurrency: 3,
        head: '',
        format: (rows) => rows.map((r) => `${r.number}:${r.sign}\n`).join(''),
      }),
    )
    const lines = csv.trim().split('\n')
    const expected = [...taken].sort((a, b) => a.number - b.number || a.sign - b.sign).map((r) => `${r.number}:${r.sign}`)
    expect(lines).toEqual(expected)
    expect(new Set(lines).size).toBe(lines.length)
    expect(lines[0]).toBe('0:0')
    expect(lines.slice(-2)).toEqual(['200:0', '950:1'])
  })

  test('usa la primera página ya leída sin volver a pedirla', async () => {
    const taken = Array.from({ length: 5 }, (_, i) => ({ number: i + 1, sign: 0 }))
    const calls: ExportSegment[] = []
    const seg = exportSegments(1, 5, 1)
    const csv = await readAll(
      orderedExportStream({
        segments: seg,
        fetchPage: fakeFetch(taken, calls)(10),
        firstPage: taken,
        pageSize: 10,
        concurrency: 4,
        head: '',
        format: (rows) => rows.map((r) => `${r.number},`).join(''),
      }),
    )
    expect(csv).toBe('1,2,3,4,5,')
    expect(calls).toEqual([])
  })

  test('un error en un tramo corta el flujo y se reporta', async () => {
    const errors: unknown[] = []
    const boom = new Error('boom')
    const stream = orderedExportStream<Row>({
      segments: exportSegments(1, 100, 1, 10),
      fetchPage: async (seg) => {
        if (seg.from === 21) throw boom
        return [{ number: seg.from ?? 0, sign: 0 }]
      },
      pageSize: 10,
      concurrency: 4,
      head: '',
      format: (rows) => rows.map((r) => `${r.number},`).join(''),
      onError: (e) => errors.push(e),
    })
    await expect(readAll(stream)).rejects.toBe(boom)
    expect(errors).toEqual([boom])
  })
})
