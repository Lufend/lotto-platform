'use client'

import { useState, useTransition } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { approveProof, rejectProof } from '@/lib/admin/actions/proofs'
import { MESSAGES } from '@/lib/domain/messages'
import type { ProofView } from '@/lib/admin/proof-list'
import { FormError, FormField, ticketLabel } from '@/components/admin/tickets/shared'
import type { Approved } from './ProofsView'

const key = (t: { number: number; sign: number }) => `${t.sign}-${t.number}`
const CHECKBOX = 'size-4 cursor-pointer accent-brand'

/** Máximo de boletos por aprobación (`admin_review_proof` acepta 1–1000 items). */
const MAX_APPROVE = 1000

/**
 * APROBAR: por defecto todos los boletos en revisión que muestra la tarjeta; se pueden desmarcar. Siempre se
 * manda la lista explícita: así no se pagan boletos de un comprobante más nuevo que el admin no vio.
 */
export function ApproveDialog({ proof, onClose, onDone }: { proof: ProofView; onClose: () => void; onDone: (a: Approved) => void }) {
  const inReview = proof.tickets.filter((t) => t.status === 'in_review')
  const [checked, setChecked] = useState<Set<string>>(() => new Set(inReview.map(key)))
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const tooMany = checked.size > MAX_APPROVE

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    if (checked.size === 0) {
      setError('Elige al menos un boleto.')
      return
    }
    if (tooMany) {
      setError(`Máximo ${MAX_APPROVE} boletos por aprobación.`)
      return
    }
    const items = inReview.filter((t) => checked.has(key(t))).map((t) => ({ number: t.number, sign: t.sign }))
    start(async () => {
      try {
        const res = await approveProof(proof.id, items)
        if (!res.ok) {
          setError(res.error)
          return
        }
        toast.success(res.paid === 1 ? '1 boleto marcado como pagado.' : `${res.paid} boletos marcados como pagados.`)
        onDone({ fullName: res.fullName, paid: res.paid })
      } catch {
        setError(MESSAGES.internal)
      }
    })
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Aprobar comprobante</DialogTitle>
            <DialogDescription>
              Los boletos marcados de {proof.fullName || 'este contacto'} en {proof.raffle.code} pasan a pagado.
            </DialogDescription>
          </DialogHeader>
          <fieldset className="grid max-h-64 gap-1.5 overflow-y-auto rounded-lg border border-neutral-200 p-3">
            <legend className="px-1 text-sm font-medium">Boletos en revisión</legend>
            {inReview.map((t) => {
              const k = key(t)
              const label = ticketLabel(t.number, t.sign, proof.raffle.digits)
              return (
                <label key={k} className="flex items-center gap-2 text-sm tabular-nums">
                  <input
                    type="checkbox"
                    className={CHECKBOX}
                    checked={checked.has(k)}
                    onChange={(e) =>
                      setChecked((prev) => {
                        const next = new Set(prev)
                        if (e.target.checked) next.add(k)
                        else next.delete(k)
                        return next
                      })
                    }
                  />
                  {label}
                </label>
              )
            })}
          </fieldset>
          {tooMany ? (
            <p className="text-xs font-medium text-amber-800">Máximo {MAX_APPROVE} boletos por aprobación: desmarca algunos.</p>
          ) : null}
          <FormError>{error}</FormError>
          <DialogFooter>
            <Button type="button" variant="outline" className="h-9" onClick={onClose} disabled={pending}>
              Cancelar
            </Button>
            <Button type="submit" className="h-9" disabled={pending || checked.size === 0 || tooMany}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {checked.size === 1 ? 'Aprobar 1 boleto' : `Aprobar ${checked.size} boletos`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** RECHAZAR: motivo obligatorio (≤ 200, visible para el participante); los boletos quedan apartados sin límite. */
export function RejectDialog({ proof, onClose }: { proof: ProofView; onClose: () => void }) {
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!reason.trim()) {
      setError('Escribe el motivo.')
      return
    }
    start(async () => {
      try {
        const res = await rejectProof(proof.id, reason)
        if (!res.ok) {
          setError(res.error)
          return
        }
        toast.success('Comprobante rechazado.')
        onClose()
      } catch {
        setError(MESSAGES.internal)
      }
    })
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Rechazar comprobante</DialogTitle>
            <DialogDescription>
              Los boletos en revisión de {proof.fullName || 'este contacto'} vuelven a &quot;apartado&quot; sin límite de tiempo: solo
              un administrador puede liberarlos.
            </DialogDescription>
          </DialogHeader>
          {proof.otherPending > 0 ? (
            <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <p>
                {proof.otherPending === 1
                  ? `Este contacto tiene otro comprobante pendiente en ${proof.raffle.code}: al rechazar este, también se cerrará (sus boletos vuelven a apartado).`
                  : `Este contacto tiene ${proof.otherPending} comprobantes pendientes más en ${proof.raffle.code}: al rechazar este, también se cerrarán (sus boletos vuelven a apartado).`}
              </p>
              {proof.newerPending ? <p className="mt-1 font-medium">Hay uno más reciente: conviene revisarlo primero.</p> : null}
            </div>
          ) : null}
          <FormField id="reject-reason" label="Motivo" hint="El participante verá este motivo en el verificador. Máx 200 caracteres.">
            <Textarea
              id="reject-reason"
              required
              maxLength={200}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="bg-white"
            />
          </FormField>
          <FormError>{error}</FormError>
          <DialogFooter>
            <Button type="button" variant="outline" className="h-9" onClick={onClose} disabled={pending}>
              Cancelar
            </Button>
            <Button type="submit" variant="destructive" className="h-9" disabled={pending}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              Rechazar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
