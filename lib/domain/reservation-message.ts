import type { PricePackage } from './pricing'
import { renderTemplate, type ReservationContext } from './templates'
import { signName } from './signs'

export type ReserveResult = {
  /** null cuando la RPC no apartó nada (todo en `rejected`). */
  reservation_id: string | null
  folio: string | null
  ok: number[]
  replaced: { original: number; replacement: number }[]
  rejected: number[]
  extra_numbers: Record<string, number[]>
  total: number
  currency: string
  seller_phone: string
  previous_unpaid: { number: number }[]
}

export const DEFAULT_RESERVATION_TEMPLATE =
  'Hola, aparté boletos de RAFFLE!!ENTER————————————ENTER*Nombre:* COMPLETENAMEENTER*Celular:* CPHONEEXTRAMESSAGEENTERENTERRESERVEDENTERPRICESENTERENTERPara pagar: PAYMENTSRESERDATE'

export function pricesText(packages: PricePackage[]): string {
  return packages
    .map((p) => `${p.qty} ${p.qty === 1 ? 'BOLETO' : 'BOLETOS'} POR $${p.total}`)
    .join('\n')
}

export function buildReservationMessage(input: {
  template: string | undefined
  raffleName: string
  digits: number
  showFolio: boolean
  result: ReserveResult
  fullName: string
  phone: string
  sign: number | null
  packages: PricePackage[]
  paymentsUrl: string
  extraMessage: string
  reservedAtLabel: string | null
}): string {
  const { result } = input
  const extras = (n: number) => result.extra_numbers[String(n)] ?? []
  // The block counts replacement targets as tickets but prints them on their own line.
  const numbers = [...result.ok, ...result.replaced.map((r) => r.replacement)]
  const ctx: ReservationContext = {
    raffleName: input.raffleName,
    digits: input.digits,
    folio: input.showFolio ? result.folio : null,
    signName: signName(input.sign)?.toLocaleUpperCase('es-MX') ?? null,
    tickets: numbers.map((number) => ({ number, extra: extras(number) })),
    replacements: result.replaced,
    rejected: result.rejected,
    previousUnpaid: result.previous_unpaid.map((p) => p.number),
    fullName: input.fullName,
    phone: input.phone,
    pricesText: pricesText(input.packages),
    paymentsUrl: input.paymentsUrl,
    extraMessage: input.extraMessage,
    reservedAt: input.reservedAtLabel,
  }
  return renderTemplate(input.template ?? DEFAULT_RESERVATION_TEMPLATE, ctx)
}
