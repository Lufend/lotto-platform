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
      .filter((t) => (t.number > after.number || (t.number === after.number && t.sign > after.sign)) && t.number < seg.before)
      .slice(0, pageSize)
  }
}

describe('exportSegments', () => {
  test('cubre [start, start+total) sin huecos; tamaño según boletos por número', () => {
    expect(exportSegments(1, 10, 1, 4)).toEqual([
      { from: 1, before: 5 },
      { from: 5, before: 9 },
      { from: 9, before: 11 },
    ])
    // Con signo: 12 boletos por número → tramos de floor(25 000 / 12) números.
    const segs = exportSegments(0, 1_000_000, 12)
    expect(segs[0]).toEqual({ from: 0, before: 2083 })
    expect(segs[segs.length - 1].before).toBe(1_000_000)
    expect(exportSegments(5, 3, 1)).toEqual([{ from: 5, before: 8 }])
  })

  test('segmentStart: el siguiente cursor es el número `from` con cualquier signo', () => {
    expect(segmentStart({ from: 0, before: 10 })).toEqual({ number: -1, sign: 12 })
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
        return [{ number: seg.from, sign: 0 }]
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
