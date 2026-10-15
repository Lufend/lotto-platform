import { describe, expect, it } from 'vitest'
import { CSV_BOM, csvField, parseImportCsv, toCsv } from '@/lib/admin/csv'
import { parseNumberList } from '@/lib/admin/number-list'
import { parseTicketParams, rpcFilters, ticketQuery } from '@/lib/admin/ticket-list'
import type { TicketItem } from '@/lib/admin/ticket-list'

const HEADER = 'numero,signo,estado,nombre,apellido,telefono,estado_mx,vendedor,origen,folio,apartado,pagado,comentario'

function item(over: Partial<TicketItem> = {}): TicketItem {
  return {
    number: 7,
    sign: 0,
    status: 'reserved',
    name: 'ANA',
    last_name: 'PÉREZ',
    phone: '8991234567',
    state: 'JALISCO',
    seller_id: null,
    seller_name: 'Vendedor 1',
    source: 't',
    folio: 'ANAX000123',
    reserved_at: '2026-10-15T18:30:00Z',
    paid_at: null,
    admin_comment: null,
    extra_numbers: [],
    reservation_id: 'r',
    contact_id: 'c',
    ...over,
  }
}

describe('toCsv', () => {
  it('cabecera exacta, ceros a la izquierda, CRLF y fechas en la zona del cliente', () => {
    const csv = toCsv([item()], 5, 'America/Mexico_City')
    const lines = csv.split('\r\n')
    expect(lines[0]).toBe(HEADER)
    expect(lines[1]).toBe('00007,,Apartado,ANA,PÉREZ,8991234567,JALISCO,Vendedor 1,TikTok,ANAX000123,2026-10-15 12:30,,')
    expect(lines[2]).toBe('')
    expect(csv.startsWith(CSV_BOM)).toBe(false)
  })

  it('entrecomilla comas, punto y coma, comillas y saltos de línea (RFC 4180)', () => {
    const csv = toCsv([item({ admin_comment: 'pagó, "en efectivo"; ok\nfin', sign: 3, status: 'paid', paid_at: '2026-10-16T00:00:00Z', source: null })], 6)
    const row = csv.split('\r\n').slice(1).join('\r\n')
    expect(row).toContain('000007,Géminis,Pagado,')
    expect(row).toContain(',Directo,')
    expect(row).toContain('2026-10-15 18:00,"pagó, ""en efectivo""; ok\nfin"\r\n')
  })

  it('neutraliza fórmulas en textos libres', () => {
    const csv = toCsv([item({ name: '=HYPERLINK("x")', admin_comment: '+1' })], 3)
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`)
    expect(csv).toContain(",'+1\r\n")
  })

  it('csvField deja intactos los campos simples y entrecomilla espacios en los extremos', () => {
    expect(csvField('Querétaro')).toBe('Querétaro')
    expect(csvField(' a')).toBe('" a"')
    expect(csvField('')).toBe('')
  })
})

describe('parseImportCsv', () => {
  const raffle = { start_from: 1, total_tickets: 1000, is_sign: false }

  it('lee columnas en cualquier orden, BOM, comillas, acentos y pagado', () => {
    const text =
      CSV_BOM +
      'Teléfono,Número,nombre,apellido,estado_mx,pagado\r\n' +
      '899 123 4567,0007,"Pérez, Ana",López,Querétaro,si\r\n' +
      '+52 899 765 4321,12,Juan,"De ""La"" O",,no\r\n'
    const { rows, errors } = parseImportCsv(text, raffle)
    expect(errors).toEqual([])
    expect(rows).toEqual([
      { line: 2, number: 7, sign: 0, phone: '8991234567', name: 'Pérez, Ana', last_name: 'López', state: 'QUERETARO', paid: true },
      { line: 3, number: 12, sign: 0, phone: '8997654321', name: 'Juan', last_name: 'De "La" O', state: '', paid: false },
    ])
  })

  it('acepta punto y coma como separador y valores 1/0/true/false', () => {
    const text = 'numero;telefono;nombre;pagado\n1;8991234567;A;1\n2;8991234567;A;0\n3;8991234567;A;TRUE\n4;8991234567;A;false\n'
    const { rows, errors } = parseImportCsv(text)
    expect(errors).toEqual([])
    expect(rows.map((r) => r.paid)).toEqual([true, false, true, false])
  })

  it('reporta errores por línea (incluye saltos de línea dentro de comillas)', () => {
    const text = [
      'numero,telefono,nombre,pagado',
      'abc,8991234567,A,',
      '5,123,A,',
      '6,8991234567,,',
      '7,8991234567,"multi',
      'línea",tal vez',
      '2000,8991234567,A,',
      '8,8991234567,A,',
      '8,8991234568,B,',
      '',
    ].join('\n')
    const { rows, errors } = parseImportCsv(text, raffle)
    expect(rows.map((r) => r.number)).toEqual([8])
    expect(errors).toEqual([
      { line: 2, message: 'Número inválido: «abc».' },
      { line: 3, message: 'Teléfono inválido (10 dígitos).' },
      { line: 4, message: 'Falta el nombre.' },
      { line: 5, message: 'Valor de «pagado» inválido (usa si o no).' },
      { line: 7, message: 'Número 2000 fuera de rango (1–1000).' },
      { line: 9, message: 'Número 8 repetido en el archivo.' },
    ])
  })

  it('un archivo exportado se puede reimportar (columnas extra ignoradas, fecha = pagado, signo por nombre)', () => {
    const exported = CSV_BOM + toCsv([item({ sign: 1, status: 'paid', paid_at: '2026-10-15T18:30:00Z', name: '=X' })], 5)
    const { rows, errors } = parseImportCsv(exported, { start_from: 0, total_tickets: 100, is_sign: true })
    expect(errors).toEqual([])
    expect(rows[0]).toMatchObject({ number: 7, sign: 1, paid: true, name: '=X', state: 'JALISCO' })
  })

  it('signo obligatorio en rifas por signo; prohibido en las demás', () => {
    const text = 'numero,signo,telefono,nombre\n1,,8991234567,A\n2,Leo,8991234567,A\n3,13,8991234567,A\n'
    expect(parseImportCsv(text, { ...raffle, is_sign: true }).errors).toEqual([
      { line: 2, message: 'Falta el signo (la rifa es por signo).' },
      { line: 4, message: 'Signo inválido.' },
    ])
    expect(parseImportCsv(text, raffle).errors[0]).toEqual({ line: 3, message: 'Esta rifa no usa signo.' })
  })

  it('cabecera sin columnas obligatorias, archivo vacío y comillas sin cerrar', () => {
    expect(parseImportCsv('numero,nombre\n1,A\n').errors).toEqual([{ line: 1, message: 'Faltan columnas: telefono.' }])
    expect(parseImportCsv('\n\n').errors).toEqual([{ line: 1, message: 'El archivo está vacío.' }])
    expect(parseImportCsv('numero,telefono,nombre\n1,8991234567,"A\n').errors).toContainEqual({ line: 2, message: 'Comillas sin cerrar.' })
  })
})

describe('parseNumberList', () => {
  const raffle = { start_from: 1, total_tickets: 60000 }

  it('comas, espacios, saltos de línea y rangos; sin repetidos y ordenado', () => {
    expect(parseNumberList('1, 5, 10-12\n5 3 ; 11 – 13', raffle)).toEqual({ numbers: [1, 3, 5, 10, 11, 12, 13], errors: [] })
    expect(parseNumberList('100 - 102', raffle).numbers).toEqual([100, 101, 102])
  })

  it('fuera de rango, texto y rangos invertidos', () => {
    const r = parseNumberList('0, 7, abc, 9-8, 60001', raffle)
    expect(r.numbers).toEqual([7])
    expect(r.errors).toEqual(['«abc» no es un número ni un rango.', 'Rango invertido: 9-8.', 'Fuera de rango (1–60000): 0, 60001.'])
  })

  it('máximo 1000 números', () => {
    expect(parseNumberList('1-1000', raffle)).toMatchObject({ errors: [] })
    expect(parseNumberList('1-1000', raffle).numbers).toHaveLength(1000)
    expect(parseNumberList('1-1001', raffle).errors).toEqual(['Máximo 1000 números por apartado.'])
    expect(parseNumberList('1-1000, 5000', raffle).errors).toEqual(['Máximo 1000 números por apartado.'])
    expect(parseNumberList('1-99999999', raffle).errors).toEqual(['Máximo 1000 números por apartado.'])
  })

  it('vacío → sin números ni errores', () => {
    expect(parseNumberList('  ', raffle)).toEqual({ numbers: [], errors: [] })
  })
})

describe('parámetros de la lista', () => {
  it('ignora valores inválidos y arma la query', () => {
    const p = parseTicketParams({ rifa: 'D001', status: 'paid', seller: 'x', source: 'z', q: '  ana ', page: '3' })
    expect(p).toEqual({ rifa: 'D001', page: 3, filters: { status: 'paid', seller: null, source: null, q: 'ana' } })
    expect(parseTicketParams(new URLSearchParams('page=-1&status=bad')).page).toBe(1)
    expect(ticketQuery('D001', p.filters, 2)).toBe('rifa=D001&status=paid&q=ana&page=2')
    expect(rpcFilters(p.filters)).toEqual({ status: 'paid', q: 'ana' })
  })
})
