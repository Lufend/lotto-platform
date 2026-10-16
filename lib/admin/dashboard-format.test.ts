import { describe, expect, it } from 'vitest'
import { countdownText, percent, sourceLabel } from './dashboard-format'

const now = new Date('2026-10-15T12:00:00Z')
const at = (ms: number) => ({ date_mode: 'DATE' as const, draw_date: new Date(now.getTime() + ms).toISOString() })
const H = 3_600_000

describe('countdownText', () => {
  it('días y horas', () => expect(countdownText(at(3 * 24 * H + 4 * H + 5 * 60_000), now)).toBe('Faltan 3 días 4 h'))
  it('singular', () => expect(countdownText(at(24 * H), now)).toBe('Faltan 1 día 0 h'))
  it('menos de un día', () => expect(countdownText(at(5 * H + 20 * 60_000), now)).toBe('Faltan 5 h 20 min'))
  it('vencido', () => expect(countdownText(at(-1000), now)).toBe('Sorteo vencido'))
  it('sin fecha', () => {
    expect(countdownText({ date_mode: 'SOLD_OUT', draw_date: at(H).draw_date }, now)).toBe('Sin fecha')
    expect(countdownText({ date_mode: 'DATE', draw_date: null }, now)).toBe('Sin fecha')
  })
})

describe('sourceLabel / percent', () => {
  it('orígenes', () => {
    expect([null, 't', 'f', 'n', 'v'].map(sourceLabel)).toEqual(['Directo', 'TikTok', 'Facebook', 'Instagram', 'Otro'])
  })
  it('porcentaje', () => {
    expect(percent(1, 4)).toBe(25)
    expect(percent(5, 0)).toBe(0)
    expect(percent(9, 4)).toBe(100)
  })
})
