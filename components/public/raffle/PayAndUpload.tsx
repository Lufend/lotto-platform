'use client'

import Link from 'next/link'
import { useId, useState } from 'react'
import { PaymentAccounts, type AccountView } from '@/components/public/PaymentAccounts'
import { payDeadlineText } from '@/lib/domain/reserve-ui'
import { ProofUploader } from './ProofUploader'

/** Datos planos (del servidor, vía RaffleList) para pagar y subir el comprobante tras apartar. */
export type PayInfo = {
  accounts: AccountView[]
  /** `tenants.payment_warning_text` */
  warning: string | null
  /** `raffles.reservation_minutes` (null = sin plazo) */
  reservationMinutes: number | null
  /** settings.proof_upload_enabled */
  proofUploadEnabled: boolean
}

type Props = {
  raffle: { id: string; code: string }
  pay: PayInfo
  /** Teléfono (10 dígitos) del formulario de apartado: solo en memoria, nunca en la URL. */
  phone: string
}

/**
 * Paso "pagar" dentro de la ventana de apartado: plazo, aviso de pago, cuentas (con copiar) y el cargador
 * del comprobante con el teléfono del apartado. Al subir: confirmación y enlace al verificador.
 */
export function PayAndUpload({ raffle, pay, phone }: Props) {
  const titleId = useId()
  const [uploaded, setUploaded] = useState(false)
  const deadline = payDeadlineText(pay.reservationMinutes)
  const verifier = `/${raffle.code}-verificador`

  if (uploaded) {
    return (
      <div className="flex flex-col gap-3">
        <p role="status" className="rounded-xl bg-green-100 px-3 py-2 text-center text-sm font-semibold text-green-900">
          Comprobante recibido, lo revisaremos pronto.
        </p>
        <Link
          href={verifier}
          className="block rounded-xl border-2 border-brand px-4 py-3 text-center text-base font-bold uppercase text-brand-text"
        >
          IR AL VERIFICADOR
        </Link>
      </div>
    )
  }

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-4">
      <h3 id={titleId} className="text-center text-base font-bold uppercase text-brand-text">
        Paga y sube tu comprobante
      </h3>
      {deadline ? (
        <p className="rounded-xl bg-amber-100 px-3 py-2 text-center text-sm font-semibold text-amber-900">{deadline}</p>
      ) : null}
      {pay.warning ? (
        <div role="note" className="rounded-xl border-2 border-amber-400 bg-amber-50 p-3 text-sm font-semibold text-amber-900">
          {pay.warning}
        </div>
      ) : null}
      <PaymentAccounts accounts={pay.accounts} />
      {pay.proofUploadEnabled ? (
        <ProofUploader raffleId={raffle.id} phone={phone} onUploaded={() => setUploaded(true)} />
      ) : (
        <p className="text-center text-sm">
          Cuando pagues, revisa el estado de tus boletos en el{' '}
          <Link href={verifier} className="font-bold text-brand-text underline">
            verificador
          </Link>
          .
        </p>
      )}
    </section>
  )
}
