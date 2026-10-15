'use client'

import { useState } from 'react'
import { FileText, ImageOff, MessageCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { formatPhone } from '@/lib/domain/phone'
import { formatMoney } from '@/lib/domain/selection'
import type { ProofView } from '@/lib/admin/proof-list'
import { StatusBadge, ticketLabel } from '@/components/admin/tickets/shared'
import { dateText } from '@/components/admin/tickets/TicketsTable'
import { ApproveDialog, RejectDialog } from './ReviewDialogs'
import type { Approved } from './ProofsView'

/** Tarjeta de un comprobante: archivo (miniatura o PDF), titular, rifa, boletos y acciones. */
export function ProofCard({
  proof,
  timeZone,
  phoneFormat,
  onApproved,
}: {
  proof: ProofView
  timeZone: string
  phoneFormat: 'north' | 'center'
  onApproved: (a: Approved) => void
}) {
  const [dialog, setDialog] = useState<'image' | 'approve' | 'reject' | null>(null)
  const name = proof.fullName || 'Sin nombre'
  const phone = formatPhone(proof.phone, phoneFormat)
  const inReview = proof.tickets.filter((t) => t.status === 'in_review')

  return (
    <article
      aria-label={`Comprobante de ${name} · ${phone}`}
      className="grid gap-4 rounded-xl border border-neutral-200 bg-white p-4 sm:grid-cols-[9rem_minmax(0,1fr)]"
    >
      <ProofFile proof={proof} onOpen={() => setDialog('image')} />

      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold">{name}</h2>
            <p className="text-sm tabular-nums text-neutral-600">{phone}</p>
          </div>
          <div className="text-right text-sm">
            <p className="font-medium">
              {proof.raffle.code} · <span className="text-neutral-600">{proof.raffle.name}</span>
            </p>
            <p className="tabular-nums text-neutral-500">Recibido {dateText(proof.createdAt, timeZone)}</p>
          </div>
        </div>

        <div>
          <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-neutral-500">Boletos del contacto</p>
          {proof.tickets.length ? (
            <ul className="flex flex-wrap gap-1.5">
              {proof.tickets.map((t) => (
                <li
                  key={`${t.sign}-${t.number}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 px-2 py-1 text-sm tabular-nums"
                >
                  <span>{ticketLabel(t.number, t.sign, proof.raffle.digits)}</span>
                  <StatusBadge status={t.status} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-neutral-500">Sin boletos (pudieron liberarse).</p>
          )}
        </div>

        {proof.status === 'pending' ? (
          <p className="text-sm">
            Total esperado: <span className="font-semibold tabular-nums">{formatMoney(proof.expectedTotal)}</span>
            <span className="text-neutral-500"> ({inReview.length === 1 ? '1 boleto en revisión' : `${inReview.length} boletos en revisión`})</span>
          </p>
        ) : null}
        {proof.status === 'rejected' && proof.rejectReason ? (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
            <span className="font-medium">Motivo del rechazo:</span> {proof.rejectReason}
          </p>
        ) : null}

        <div className="flex flex-wrap gap-2">
          {proof.status === 'pending' ? (
            <>
              <Button className="h-9 font-semibold" disabled={inReview.length === 0} onClick={() => setDialog('approve')}>
                APROBAR
              </Button>
              <Button variant="destructive" className="h-9 font-semibold" onClick={() => setDialog('reject')}>
                RECHAZAR
              </Button>
            </>
          ) : null}
          {proof.status === 'approved' && proof.whatsappUrl ? (
            <Button asChild variant="outline" className="h-9 bg-white font-semibold">
              <a href={proof.whatsappUrl} target="_blank" rel="noopener noreferrer">
                <MessageCircle aria-hidden /> WHATSAPP: PAGO CONFIRMADO
              </a>
            </Button>
          ) : null}
        </div>
      </div>

      {dialog === 'image' && proof.file.url ? (
        <Dialog open onOpenChange={(o) => !o && setDialog(null)}>
          <DialogContent className="sm:max-w-3xl">
            <DialogHeader>
              <DialogTitle>Comprobante de {name}</DialogTitle>
              <DialogDescription>
                {proof.raffle.code} · {phone}
              </DialogDescription>
            </DialogHeader>
            {/* eslint-disable-next-line @next/next/no-img-element -- URL firmada temporal del almacenamiento privado */}
            <img src={proof.file.url} alt={`Comprobante de ${name}`} className="max-h-[75vh] w-full rounded-lg object-contain" />
          </DialogContent>
        </Dialog>
      ) : null}
      {dialog === 'approve' ? (
        <ApproveDialog
          proof={proof}
          onClose={() => setDialog(null)}
          onDone={(a) => {
            setDialog(null)
            onApproved(a)
          }}
        />
      ) : null}
      {dialog === 'reject' ? <RejectDialog proof={proof} onClose={() => setDialog(null)} /> : null}
    </article>
  )
}

function ProofFile({ proof, onOpen }: { proof: ProofView; onOpen: () => void }) {
  const box = 'flex h-36 w-full items-center justify-center overflow-hidden rounded-lg border border-neutral-200 bg-neutral-50 sm:w-36'
  if (!proof.file.url) {
    return (
      <div className={`${box} flex-col gap-1 text-xs text-neutral-500`}>
        <ImageOff aria-hidden className="size-5" />
        Archivo no disponible
      </div>
    )
  }
  if (proof.file.kind === 'pdf') {
    return (
      <div className={`${box} flex-col gap-2`}>
        <FileText aria-hidden className="size-8 text-neutral-400" />
        <a href={proof.file.url} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-brand underline-offset-2 hover:underline">
          Ver PDF
        </a>
      </div>
    )
  }
  return (
    <button type="button" onClick={onOpen} className={`${box} cursor-zoom-in`} aria-label="Ver comprobante completo">
      {/* eslint-disable-next-line @next/next/no-img-element -- URL firmada temporal del almacenamiento privado */}
      <img src={proof.file.url} alt="Miniatura del comprobante" loading="lazy" className="size-full object-contain" />
    </button>
  )
}
