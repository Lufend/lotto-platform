import { classifyReserve, failRows, mapLimit, mergeSummary, sortFailures, emptySummary, TAKEN_REASON, NOT_RESERVED_REASON } from '@/lib/admin/import-report'

const row = (line: number, number: number, sign = 0) => ({ line, number, sign })

test('classifyReserve: apartados, ocupados (taken) y ausentes (error) por fila', () => {
  const rows = [row(2, 10), row(3, 11), row(4, 12)]
  const r = classifyReserve(rows, { ok: [10], rejected: [11] })
  expect(r.reserved).toEqual([rows[0]])
  expect(r.failures).toEqual([
    { line: 3, number: 11, sign: 0, kind: 'taken', reason: TAKEN_REASON },
    { line: 4, number: 12, sign: 0, kind: 'error', reason: NOT_RESERVED_REASON },
  ])
})

test('failRows, mergeSummary y sortFailures', () => {
  const a = emptySummary()
  mergeSummary(a, { reserved: 2, paid: 1, failures: failRows([row(9, 1)], 'x') })
  mergeSummary(a, { reserved: 1, paid: 0, failures: failRows([row(3, 5, 2)], 'y') })
  expect(a.reserved).toBe(3)
  expect(a.paid).toBe(1)
  expect(sortFailures(a.failures).map((f) => f.line)).toEqual([3, 9])
})

test('mapLimit: respeta el límite y conserva el orden', async () => {
  let running = 0
  let peak = 0
  const out = await mapLimit([5, 1, 4, 2, 3, 6, 7], 3, async (v) => {
    running++
    peak = Math.max(peak, running)
    await new Promise((r) => setTimeout(r, v))
    running--
    return v * 10
  })
  expect(out).toEqual([50, 10, 40, 20, 30, 60, 70])
  expect(peak).toBe(3)
  expect(await mapLimit([], 4, async () => 1)).toEqual([])
})

test('mapLimit: si una tarea lanza, no empieza otras, espera las que están en curso y relanza', async () => {
  const started: number[] = []
  const finished: number[] = []
  const p = mapLimit([1, 2, 3, 4, 5, 6], 2, async (v) => {
    started.push(v)
    await new Promise((r) => setTimeout(r, v === 1 ? 1 : 20))
    if (v === 1) throw new Error('boom')
    finished.push(v)
    return v
  })
  await expect(p).rejects.toThrow('boom')
  // 1 y 2 empezaron a la vez; tras el error de 1 no empieza ninguna más y 2 termina antes de relanzar.
  expect(started).toEqual([1, 2])
  expect(finished).toEqual([2])
})
