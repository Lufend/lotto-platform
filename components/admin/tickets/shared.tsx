'use client'

import type { ReactNode } from 'react'
import { Label } from '@/components/ui/label'
import { formatNumber } from '@/lib/domain/opportunities'
import { signName } from '@/lib/domain/signs'
import { STATUS_LABEL, type TicketStatus } from '@/lib/admin/ticket-list'
import type { TicketsRaffle } from '@/lib/admin/tickets'

export type RaffleInfo = Pick<TicketsRaffle, 'id' | 'code' | 'name' | 'digits' | 'start_from' | 'total_tickets' | 'is_sign' | 'max_per_reservation' | 'reservation_minutes'>

export const SELECT_CLASS =
  'h-9 w-full rounded-lg border border-input bg-white px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'

const STATUS_CLASS: Record<TicketStatus, string> = {
  reserved: 'bg-amber-100 text-amber-800',
  in_review: 'bg-sky-100 text-sky-800',
  paid: 'bg-emerald-100 text-emerald-800',
}

export function StatusBadge({ status }: { status: TicketStatus }) {
  return (
    <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_CLASS[status] ?? ''}`}>
      {STATUS_LABEL[status] ?? status}
    </span>
  )
}

/** "00012" o "00012 · Aries" en rifas por signo. */
export function ticketLabel(number: number, sign: number, digits: number): string {
  const s = signName(sign)
  return s ? `${formatNumber(number, digits)} · ${s}` : formatNumber(number, digits)
}

/** Etiqueta + control + ayuda/error. */
export function FormField({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string
  label: string
  hint?: ReactNode
  error?: string | null
  children: ReactNode
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-xs font-medium text-red-700">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-xs text-neutral-500">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

export function FormError({ children }: { children: ReactNode }) {
  if (!children) return null
  return (
    <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
      {children}
    </p>
  )
}
