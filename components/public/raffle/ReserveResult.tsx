'use client'

import Link from 'next/link'
import { useId } from 'react'
import { formatNumber } from '@/lib/domain/opportunities'
import type { ReserveResult as Result } from '@/lib/domain/reservation-message'
import { priceLine } from '@/lib/domain/selection'
import { PayAndUpload, type PayInfo } from './PayAndUpload'

export type ReserveNext = { kind: 'pay' } | { kind: 'redirect'; url: string } | null

type Props = {
  result: Result
  next: ReserveNext
  raffle: { id: string; code: string }
  pay: PayInfo
  /** Teléfono del apartado (solo en memoria) para subir el comprobante. */
  phone: string
  digits: number
  isFree: boolean
  /** settings.show_folio */
  showFolio: boolean
  onClose: () => void
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex flex-col gap-1">
      <h3 id={id} className="text-sm font-bold uppercase">
        {title}
      </h3>
      {children}
    </section>
  )
}

const chip = 'rounded-full bg-neutral-100 px-2.5 py-0.5 text-sm font-bold tabular-nums text-neutral-900'
const cta = 'block rounded-xl border-2 px-4 py-3 text-center text-base font-bold uppercase'

/** Resultado del apartado: apartados, reemplazados, rechazados, total y siguiente paso (pagar o continuar). */
export function ReserveResult({ result, next, raffle, pay, phone, digits, isFree, showFolio, onClose }: Props) {
  const fmt = (n: number) => formatNumber(n, digits)
  const count = result.ok.length + result.replaced.length

  if (next === null) {
    return (
      <div className="flex flex-col gap-4">
        {result.rejected.length > 0 ? (
          <Section title="Rechazados">
            <ul className="flex flex-wrap gap-1.5">
              {result.rejected.map((n) => (
                <li key={n} className={chip}>
                  {fmt(n)}
                </li>
              ))}
            </ul>
          </Section>
        ) : null}
        <p role="alert" className="rounded-xl bg-amber-100 px-3 py-2 text-center text-sm font-semibold text-amber-900">
          No pudimos apartar ninguno de tus números, elige otros.
        </p>
        <button type="button" onClick={onClose} className={`${cta} border-brand bg-brand text-brand-contrast`}>
          ELEGIR OTROS
        </button>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      {result.ok.length > 0 ? (
        <Section title="Apartados">
          <ul className="flex flex-wrap gap-1.5">
            {result.ok.map((n) => (
              <li key={n} className={chip}>
                {fmt(n)}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {result.replaced.length > 0 ? (
        <Section title="Reemplazados (alguien más los apartó)">
          <ul className="flex flex-col gap-0.5 text-sm font-semibold tabular-nums">
            {result.replaced.map((r) => (
              <li key={r.original}>{`${fmt(r.original)} → ${fmt(r.replacement)}`}</li>
            ))}
          </ul>
        </Section>
      ) : null}
      {result.rejected.length > 0 ? (
        <Section title="Rechazados">
          <ul className="flex flex-wrap gap-1.5">
            {result.rejected.map((n) => (
              <li key={n} className={`${chip} line-through`}>
                {fmt(n)}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <div className="rounded-xl bg-brand-soft px-3 py-2 text-center">
        <p className="text-base font-bold uppercase">{priceLine(count, result.total, isFree)}</p>
        {showFolio && result.folio ? <p className="text-sm font-semibold">Folio: {result.folio}</p> : null}
      </div>

      {next.kind === 'pay' ? (
        <PayAndUpload raffle={raffle} pay={pay} phone={phone} />
      ) : (
        <>
          <p className="text-center text-sm">Continuando…</p>
          <Link href={next.url} className={`${cta} border-brand bg-brand text-brand-contrast`}>
            CONTINUAR
          </Link>
        </>
      )}
    </div>
  )
}
