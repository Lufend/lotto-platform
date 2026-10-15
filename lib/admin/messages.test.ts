import { describe, expect, it } from 'vitest'
import { DEFAULT_PAYMENT_CONFIRMED_TEMPLATE, buildPaymentConfirmedMessage, paymentConfirmedWaLink } from './messages'

describe('buildPaymentConfirmedMessage', () => {
  it('plantilla por defecto con 2 números', () => {
    expect(
      buildPaymentConfirmedMessage({
        template: DEFAULT_PAYMENT_CONFIRMED_TEMPLATE,
        raffleName: 'GRAN RIFA',
        fullName: 'JUAN PÉREZ',
        numbers: [2, 1],
        digits: 5,
      }),
    ).toBe('¡Hola JUAN PÉREZ!\nConfirmamos tu pago de *GRAN RIFA*.\n\n*Boletos pagados:*\n*00001*\n*00002*\n¡Mucha suerte! 🍀')
  })

  it('una sola pasada: los valores no se vuelven a reemplazar', () => {
    expect(
      buildPaymentConfirmedMessage({
        template: 'COMPLETENAME|RAFFLE|NUMBERS',
        raffleName: 'RIFA ENTER',
        fullName: 'NUMBERS RAFFLE',
        numbers: [7],
        digits: 3,
      }),
    ).toBe('NUMBERS RAFFLE|RIFA ENTER|*007*')
  })
})

describe('paymentConfirmedWaLink', () => {
  it('usa la plantilla por defecto si no hay una del cliente', () => {
    const url = new URL(
      paymentConfirmedWaLink({ template: undefined, countryCode: '52', phone: '8991234567', raffleName: 'R', fullName: 'ANA', numbers: [3], digits: 2 }),
    )
    expect(url.searchParams.get('phone')).toBe('5218991234567')
    expect(url.searchParams.get('text')).toBe('¡Hola ANA!\nConfirmamos tu pago de *R*.\n\n*Boletos pagados:*\n*03*\n¡Mucha suerte! 🍀')
  })
  it('usa la plantilla del cliente', () => {
    const url = new URL(
      paymentConfirmedWaLink({ template: 'Pagado: NUMBERS', countryCode: '1', phone: '8991234567', raffleName: 'R', fullName: 'A', numbers: [1, 2], digits: 1 }),
    )
    expect(url.searchParams.get('phone')).toBe('18991234567')
    expect(url.searchParams.get('text')).toBe('Pagado: *1*\n*2*')
  })
})
