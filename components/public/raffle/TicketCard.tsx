import Link from 'next/link'
import type { Ref } from 'react'
import { formatReservedAt } from '@/lib/domain/dates'
import { extraNumbers, formatNumber, type OpportunityType } from '@/lib/domain/opportunities'
import { signName } from '@/lib/domain/signs'

/** Datos planos de la rifa que necesitan las islas del verificador y del boleto. */
export type TicketRaffle = {
  id: string
  code: string
  title: string
  digits: number
  start_from: number
  total_tickets: number
  is_sign: boolean
  ticket_prize_image: string | null
  opportunity_type: OpportunityType
  opportunity_offsets: number[]
}

/** Settings del cliente que afectan la tarjeta y el verificador. */
export type TicketFlags = {
  unpaidLabel: string
  proofUploadEnabled: boolean
  hideReservationDate: boolean
  timeZone: string
}

/** Un renglón de `POST /api/tickets` (titular ya enmascarado por la BD). */
export type TicketItem = {
  number: number
  sign: number
  status: 'reserved' | 'in_review' | 'paid'
  extra_numbers: number[] | null
  admin_comment: string | null
  holder: string | null
  reserved_at: string | null
  paid_at: string | null
}

const BADGE: Record<TicketItem['status'], string> = {
  reserved: 'bg-red-600 text-white',
  in_review: 'bg-amber-400 text-amber-950',
  paid: 'bg-green-600 text-white',
}

function statusLabel(status: TicketItem['status'], unpaidLabel: string): string {
  if (status === 'paid') return 'PAGADO'
  if (status === 'in_review') return 'EN REVISIÓN'
  return unpaidLabel
}

type Props = {
  raffle: TicketRaffle
  flags: TicketFlags
  item: TicketItem
  /** Versión grande (página del boleto): imagen del premio y nombre de la rifa. */
  large?: boolean
  /** Muestra el enlace "VER BOLETO" a `/{code}-boleto?n=`. */
  showLink?: boolean
  ref?: Ref<HTMLElement>
}

/** Tarjeta de un boleto: número, signo, oportunidades, titular, estado, comentario y fecha. */
export function TicketCard({ raffle, flags, item, large = false, showLink = false, ref }: Props) {
  const fmt = formatNumber(item.number, raffle.digits)
  const sign = raffle.is_sign ? signName(item.sign) : null
  const extras =
    item.extra_numbers ?? extraNumbers(item.number, raffle.opportunity_offsets, raffle.opportunity_type, raffle.digits)
  let reserved: string | null = null
  if (!flags.hideReservationDate && item.reserved_at) {
    const d = new Date(item.reserved_at)
    if (!Number.isNaN(d.getTime())) reserved = formatReservedAt(d, flags.timeZone)
  }

  return (
    <article
      ref={ref}
      aria-label={`Boleto ${fmt}`}
      className={`flex flex-col gap-2 rounded-2xl border-2 border-brand bg-white text-neutral-900 ${large ? 'p-5' : 'p-4'}`}
    >
      {large && raffle.ticket_prize_image ? (
        // eslint-disable-next-line @next/next/no-img-element -- se exporta a PNG con html-to-image
        <img
          src={raffle.ticket_prize_image}
          alt="Premio"
          crossOrigin="anonymous"
          className="aspect-video w-full rounded-xl object-cover"
        />
      ) : null}
      {large ? <p className="text-center text-lg font-bold uppercase text-brand-text">{raffle.title}</p> : null}
      <div className="flex items-center justify-between gap-3">
        <div className="flex flex-col">
          <span className="text-xs font-semibold uppercase text-neutral-500">Boleto</span>
          <span className={`font-bold tabular-nums leading-none ${large ? 'text-5xl' : 'text-3xl'}`}>{fmt}</span>
        </div>
        <span className={`rounded-full px-3 py-1 text-sm font-bold uppercase ${BADGE[item.status]}`}>
          {statusLabel(item.status, flags.unpaidLabel)}
        </span>
      </div>
      {sign ? (
        <p className="text-sm">
          <span className="font-semibold uppercase">Signo: </span>
          <span>{sign}</span>
        </p>
      ) : null}
      {extras.length > 0 ? (
        <p className="text-sm">
          <span className="font-semibold uppercase">Oportunidades: </span>
          <span className="tabular-nums">({extras.map((n) => formatNumber(n, raffle.digits)).join(', ')})</span>
        </p>
      ) : null}
      {item.holder ? (
        <p className="text-sm">
          <span className="font-semibold uppercase">Titular: </span>
          <span>{item.holder}</span>
        </p>
      ) : null}
      {reserved ? (
        <p className="text-sm">
          <span className="font-semibold uppercase">Apartado: </span>
          <span>{reserved}</span>
        </p>
      ) : null}
      {item.admin_comment ? (
        <p className="rounded-xl bg-neutral-100 px-3 py-2 text-sm">
          <span className="font-semibold uppercase">Nota: </span>
          {item.admin_comment}
        </p>
      ) : null}
      {showLink ? (
        <Link
          href={`/${raffle.code}-boleto?n=${item.number}`}
          className="self-start rounded-xl border-2 border-brand px-3 py-1.5 text-sm font-bold uppercase text-brand-text"
        >
          VER BOLETO
        </Link>
      ) : null}
    </article>
  )
}
