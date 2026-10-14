import { buildReservedBlock, renderTemplate, type ReservationContext } from '../templates'

const ctx: ReservationContext = {
  raffleName: 'SCM 245', digits: 5, folio: 'JUAN123456', signName: null,
  tickets: [{ number: 1, extra: [60001] }, { number: 9, extra: [60009] }],
  replacements: [{ original: 2, replacement: 9 }], rejected: [5], previousUnpaid: [7],
  fullName: 'JUAN PÉREZ', phone: '8991234567', pricesText: '1 BOLETO POR $59',
  paymentsUrl: 'https://demo.test/pagos', extraMessage: '', reservedAt: null,
}

test('buildReservedBlock', () => {
  expect(buildReservedBlock(ctx)).toBe(
    '*Folio:* JUAN123456\n\n' +
    '🎟️ *2 BOLETOS APARTADOS:*\n' +
    '*00001* (60001)\n' +
    '⚠️Boleto *00002* (Apartado por alguien más) reemplazado por *00009* (60009)\n' +
    '\n⚠️*Boletos RECHAZADOS:*\n*00005*\n' +
    '\nAdemás de lo anterior, estos *1* boletos apartados no pagados están a tu nombre:\n*00007*\n'
  )
})

test('renderTemplate', () => {
  expect(renderTemplate('Hola, reservé del RAFFLE!!ENTER*Nombre:* COMPLETENAMEENTER*Cel:* CPHONEEXTRAMESSAGEENTERRESERVED', ctx))
    .toBe('Hola, reservé del SCM 245!!\n*Nombre:* JUAN PÉREZ\n*Cel:* 8991234567\n' + buildReservedBlock(ctx))
})

test('inserted text is not reprocessed; optional keywords', () => {
  const c = { ...ctx, fullName: 'ENTER', extraMessage: 'hola', reservedAt: 'ayer' }
  expect(renderTemplate('COMPLETENAME|EXTRAMESSAGE|RESERDATE|PRICES|PAYMENTS', c))
    .toBe('ENTER|\n\nhola|\n\nayer|1 BOLETO POR $59|https://demo.test/pagos')
})

test('singular, signo, sin folio', () => {
  const c: ReservationContext = { ...ctx, folio: null, signName: 'ARIES', tickets: [{ number: 1, extra: [] }], replacements: [], rejected: [], previousUnpaid: [] }
  expect(buildReservedBlock(c)).toBe('SIGNO: *ARIES*\n🎟️ *1 BOLETO APARTADO:*\n*00001*\n')
})

test('401 boletos con extras: sin paréntesis', () => {
  const tickets = Array.from({ length: 401 }, (_, i) => ({ number: i + 1, extra: [60001 + i] }))
  const out = buildReservedBlock({ ...ctx, folio: null, replacements: [], rejected: [], previousUnpaid: [], tickets })
  expect(out).not.toContain('(')
  const out400 = buildReservedBlock({ ...ctx, folio: null, replacements: [], rejected: [], previousUnpaid: [], tickets: tickets.slice(0, 400) })
  expect(out400).toContain('(60001)')
})

test('rechazados y previos: un boleto por línea', () => {
  const c: ReservationContext = {
    ...ctx, folio: null, tickets: [{ number: 1, extra: [] }], replacements: [],
    rejected: [5, 6], previousUnpaid: [7, 8],
  }
  expect(buildReservedBlock(c)).toBe(
    '🎟️ *1 BOLETO APARTADO:*\n*00001*\n' +
    '\n⚠️*Boletos RECHAZADOS:*\n*00005*\n*00006*\n' +
    '\nAdemás de lo anterior, estos *2* boletos apartados no pagados están a tu nombre:\n*00007*\n*00008*\n'
  )
})
