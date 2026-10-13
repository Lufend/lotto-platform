import { formatNumber } from './opportunities'

export type ReservedTicket = { number: number; extra: number[] }
export type ReservationContext = {
  raffleName: string
  digits: number
  folio: string | null
  signName: string | null
  tickets: ReservedTicket[]
  replacements: { original: number; replacement: number }[]
  rejected: number[]
  previousUnpaid: number[]
  fullName: string
  phone: string
  pricesText: string
  paymentsUrl: string
  extraMessage: string
  reservedAt: string | null
}

const MAX_TICKETS_WITH_EXTRAS = 400

export function buildReservedBlock(ctx: ReservationContext): string {
  const { digits, tickets } = ctx
  const fmt = (n: number) => formatNumber(n, digits)
  const showExtras =
    tickets.length <= MAX_TICKETS_WITH_EXTRAS && tickets.some((t) => t.extra.length > 0)
  const extraText = (t: ReservedTicket | undefined) =>
    showExtras && t && t.extra.length > 0 ? ` (${t.extra.map(fmt).join(', ')})` : ''

  const replacedTo = new Set(ctx.replacements.map((r) => r.replacement))
  let out = ''
  if (ctx.folio !== null) out += `*Folio:* ${ctx.folio}\n\n`
  if (ctx.signName) out += `SIGNO: *${ctx.signName}*\n`
  out += `🎟️ *${tickets.length} ${tickets.length === 1 ? 'BOLETO APARTADO' : 'BOLETOS APARTADOS'}:*\n`
  for (const t of tickets) {
    if (replacedTo.has(t.number)) continue
    out += `*${fmt(t.number)}*${extraText(t)}\n`
  }
  for (const r of ctx.replacements) {
    const target = tickets.find((t) => t.number === r.replacement)
    out += `⚠️Boleto *${fmt(r.original)}* (Apartado por alguien más) reemplazado por *${fmt(r.replacement)}*${extraText(target)}\n`
  }
  if (ctx.rejected.length > 0) {
    out += `\n⚠️*Boletos RECHAZADOS:*\n${ctx.rejected.map((n) => `*${fmt(n)}*`).join(', ')}\n`
  }
  if (ctx.previousUnpaid.length > 0) {
    out += `\nAdemás de lo anterior, estos *${ctx.previousUnpaid.length}* boletos apartados no pagados están a tu nombre:\n${ctx.previousUnpaid.map((n) => `*${fmt(n)}*`).join(', ')}\n`
  }
  return out
}

export function renderTemplate(template: string, ctx: ReservationContext): string {
  return template.replace(
    /ENTER|RAFFLE|RESERVED|RESERDATE|COMPLETENAME|CPHONE|PRICES|PAYMENTS|EXTRAMESSAGE/g,
    (kw) => {
      switch (kw) {
        case 'ENTER': return '\n'
        case 'RAFFLE': return ctx.raffleName
        case 'RESERVED': return buildReservedBlock(ctx)
        case 'RESERDATE': return ctx.reservedAt ? '\n\n' + ctx.reservedAt : ''
        case 'COMPLETENAME': return ctx.fullName
        case 'CPHONE': return ctx.phone
        case 'PRICES': return ctx.pricesText
        case 'PAYMENTS': return ctx.paymentsUrl
        case 'EXTRAMESSAGE': return ctx.extraMessage ? '\n\n' + ctx.extraMessage : ''
        default: return kw
      }
    },
  )
}
