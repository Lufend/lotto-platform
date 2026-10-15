'use client'

import { useState, useTransition } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { commentTickets, markPaid, reassignTickets, releaseTickets, type BulkResult } from '@/lib/admin/actions/tickets'
import { MESSAGES } from '@/lib/domain/messages'
import type { TicketKey } from '@/lib/admin/ticket-list'
import { ContactFields, emptyContact } from './ContactFields'
import { FormError, FormField } from './shared'

export type BulkKind = 'paid' | 'release' | 'reassign' | 'comment'

const TITLES: Record<BulkKind, string> = {
  paid: 'Marcar pagado',
  release: 'Liberar boletos',
  reassign: 'Reasignar boletos',
  comment: 'Comentario',
}

const DONE: Record<BulkKind, (n: number) => string> = {
  paid: (n) => (n === 1 ? '1 boleto marcado como pagado.' : `${n} boletos marcados como pagados.`),
  release: (n) => (n === 1 ? '1 boleto liberado.' : `${n} boletos liberados.`),
  reassign: (n) => (n === 1 ? '1 boleto reasignado.' : `${n} boletos reasignados.`),
  comment: (n) => (n === 1 ? 'Comentario guardado en 1 boleto.' : `Comentario guardado en ${n} boletos.`),
}

const plural = (n: number) => (n === 1 ? '1 boleto seleccionado' : `${n} boletos seleccionados`)

/** Diálogo de una acción masiva sobre los boletos seleccionados. */
export function BulkActionDialog({
  kind,
  onClose,
  raffleId,
  items,
  states,
  onDone,
}: {
  kind: BulkKind
  onClose: () => void
  raffleId: string
  items: TicketKey[]
  states: readonly string[]
  onDone: (message: string) => void
}) {
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [comment, setComment] = useState('')
  const [contact, setContact] = useState(emptyContact)

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    if (kind === 'release' && !reason.trim()) {
      setError('Escribe el motivo.')
      return
    }
    start(async () => {
      let res: BulkResult
      try {
        res =
          kind === 'paid'
            ? await markPaid(raffleId, items)
            : kind === 'release'
              ? await releaseTickets(raffleId, items, reason)
              : kind === 'reassign'
                ? await reassignTickets(raffleId, items, contact)
                : await commentTickets(raffleId, items, comment)
      } catch {
        res = { ok: false, error: MESSAGES.internal }
      }
      if (!res.ok) {
        setError(res.error)
        return
      }
      onDone(DONE[kind](res.count))
    })
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{TITLES[kind]}</DialogTitle>
            <DialogDescription>
              {plural(items.length)}.
              {kind === 'paid' ? ' Los apartados y en revisión pasan a pagado.' : null}
              {kind === 'release' ? ' Vuelven a quedar libres en el sitio. Los pagados no se pueden liberar.' : null}
              {kind === 'reassign' ? ' Pasan al titular que indiques (se crea o actualiza su contacto).' : null}
              {kind === 'comment' ? ' Nota interna; déjalo vacío para borrarla.' : null}
            </DialogDescription>
          </DialogHeader>

          {kind === 'release' ? (
            <FormField id="bulk-reason" label="Motivo" hint="Obligatorio, máx 200 caracteres.">
              <Textarea id="bulk-reason" required maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} className="bg-white" />
            </FormField>
          ) : null}
          {kind === 'comment' ? (
            <FormField id="bulk-comment" label="Comentario" hint="Máx 500 caracteres.">
              <Textarea id="bulk-comment" maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} className="bg-white" />
            </FormField>
          ) : null}
          {kind === 'reassign' ? <ContactFields idPrefix="bulk-to" value={contact} onChange={setContact} states={states} /> : null}

          <FormError>{error}</FormError>
          <DialogFooter className="m-0 rounded-none border-0 bg-transparent p-0">
            <Button type="button" variant="outline" className="h-9" onClick={onClose} disabled={pending}>
              Cancelar
            </Button>
            <Button type="submit" className="h-9" disabled={pending} variant={kind === 'release' ? 'destructive' : 'default'}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {kind === 'paid' ? 'Confirmar pago' : kind === 'release' ? 'Liberar' : kind === 'reassign' ? 'Reasignar' : 'Guardar comentario'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
