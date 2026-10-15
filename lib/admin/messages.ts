import { formatNumber } from '@/lib/domain/opportunities'
import { waLink } from '@/lib/domain/phone'

/** Mensajes de WhatsApp del panel (puro: servidor y cliente). */

/** Plantilla "pago confirmado" si el cliente no configuró `templates.payment_confirmed`. */
export const DEFAULT_PAYMENT_CONFIRMED_TEMPLATE =
  '¡Hola COMPLETENAME!ENTERConfirmamos tu pago de *RAFFLE*.ENTERENTER*Boletos pagados:*ENTERNUMBERSENTER¡Mucha suerte! 🍀'

/**
 * Arma el mensaje de pago confirmado. Claves: ENTER (salto de línea), RAFFLE, COMPLETENAME y NUMBERS
 * (`*00001*\n*00002*`, ordenados, con los dígitos de la rifa). Una sola pasada: el texto insertado no
 * se vuelve a interpretar.
 */
export function buildPaymentConfirmedMessage(input: {
  template: string
  raffleName: string
  fullName: string
  numbers: number[]
  digits: number
}): string {
  const numbers = [...input.numbers]
    .sort((a, b) => a - b)
    .map((n) => `*${formatNumber(n, input.digits)}*`)
    .join('\n')
  return input.template.replace(/ENTER|RAFFLE|COMPLETENAME|NUMBERS/g, (kw) => {
    switch (kw) {
      case 'ENTER': return '\n'
      case 'RAFFLE': return input.raffleName
      case 'COMPLETENAME': return input.fullName
      case 'NUMBERS': return numbers
      default: return kw
    }
  })
}

/** Enlace de WhatsApp con el mensaje de pago confirmado (`template` null → plantilla por defecto). */
export function paymentConfirmedWaLink(input: {
  template: string | null | undefined
  countryCode: string
  phone: string
  raffleName: string
  fullName: string
  numbers: number[]
  digits: number
}): string {
  const message = buildPaymentConfirmedMessage({
    template: input.template ?? DEFAULT_PAYMENT_CONFIRMED_TEMPLATE,
    raffleName: input.raffleName,
    fullName: input.fullName,
    numbers: input.numbers,
    digits: input.digits,
  })
  return waLink(input.phone, input.countryCode, message)
}
