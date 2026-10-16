'use client'

import { useState, useTransition } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { FormError, FormField, SELECT_CLASS, StatusBadge, ticketLabel } from '@/components/admin/tickets/shared'
import { setContactBlocked, updateContact } from '@/lib/admin/actions/contacts'
import type { ContactDetail, HistoryRaffle } from '@/lib/admin/contact-list'
import { formatReservedAt } from '@/lib/domain/dates'
import { MESSAGES } from '@/lib/domain/messages'
import { BlockedBadge } from './BlockedBadge'

const PROOF_LABEL = { pending: 'En revisión', approved: 'Aprobado', rejected: 'Rechazado', closed: 'Cerrado' } as const

export function ContactDetailView({ contact, states, timeZone }: { contact: ContactDetail; states: string[]; timeZone: string }) {
  return (
    <div className="space-y-6">
      <EditCard contact={contact} states={states} />
      <BlockCard contact={contact} />
      <History history={contact.history} timeZone={timeZone} />
    </div>
  )
}

function EditCard({ contact, states }: { contact: ContactDetail; states: string[] }) {
  const [name, setName] = useState(contact.name ?? '')
  const [lastName, setLastName] = useState(contact.lastName ?? '')
  const [state, setState] = useState(contact.state ?? '')
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const options = state && !states.includes(state) ? [state, ...states] : states

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    start(async () => {
      try {
        const res = await updateContact(contact.id, { name, lastName, state })
        if (!res.ok) {
          setError(res.error)
          return
        }
        toast.success('Datos guardados.')
      } catch {
        setError(MESSAGES.internal)
      }
    })
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded-xl border border-neutral-200 bg-white p-4" aria-label="Datos del participante">
      <div className="flex items-center gap-2">
        <h2 className="text-base font-semibold">Datos</h2>
        {contact.blocked ? <BlockedBadge /> : null}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <FormField id="c-name" label="Nombre">
          <Input id="c-name" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} className="h-9 bg-white" />
        </FormField>
        <FormField id="c-last" label="Apellido">
          <Input id="c-last" maxLength={100} value={lastName} onChange={(e) => setLastName(e.target.value)} className="h-9 bg-white" />
        </FormField>
        <FormField id="c-state" label="Estado">
          <select id="c-state" value={state} onChange={(e) => setState(e.target.value)} className={SELECT_CLASS}>
            <option value="">Sin estado</option>
            {options.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </FormField>
      </div>
      <FormError>{error}</FormError>
      <Button type="submit" disabled={pending} className="h-9">
        {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Guardar
      </Button>
    </form>
  )
}

function BlockCard({ contact }: { contact: ContactDetail }) {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const target = !contact.blocked

  const confirm = () => {
    setError(null)
    start(async () => {
      try {
        const res = await setContactBlocked(contact.id, target)
        if (!res.ok) {
          setError(res.error)
          return
        }
        toast.success(target ? 'Participante bloqueado.' : 'Participante desbloqueado.')
        setOpen(false)
      } catch {
        setError(MESSAGES.internal)
      }
    })
  }

  return (
    <section aria-label="Bloqueo" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-white p-4">
      <p className="text-sm text-neutral-600">
        {contact.blocked
          ? 'Este participante está bloqueado: no puede apartar boletos en el sitio público.'
          : 'Si lo bloqueas, no podrá apartar boletos desde el sitio público.'}
      </p>
      <Button variant={target ? 'destructive' : 'outline'} className="h-9" onClick={() => setOpen(true)}>
        {target ? 'Bloquear' : 'Desbloquear'}
      </Button>
      <Dialog open={open} onOpenChange={(o) => !pending && setOpen(o)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{target ? 'Bloquear participante' : 'Desbloquear participante'}</DialogTitle>
            <DialogDescription>
              {target
                ? 'No podrá apartar boletos con este teléfono hasta que lo desbloquees. Sus boletos actuales no cambian.'
                : 'Podrá volver a apartar boletos con este teléfono.'}
            </DialogDescription>
          </DialogHeader>
          <FormError>{error}</FormError>
          <DialogFooter>
            <Button variant="outline" disabled={pending} onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button variant={target ? 'destructive' : 'default'} disabled={pending} onClick={confirm}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} {target ? 'Sí, bloquear' : 'Sí, desbloquear'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}

function History({ history, timeZone }: { history: HistoryRaffle[]; timeZone: string }) {
  const fmt = (iso: string) => formatReservedAt(new Date(iso), timeZone)
  return (
    <section aria-label="Historial" className="space-y-3">
      <h2 className="text-base font-semibold">Historial</h2>
      {history.length === 0 ? (
        <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-8 text-center text-sm text-neutral-500">
          Este participante no tiene boletos ni comprobantes.
        </div>
      ) : (
        history.map((r) => (
          <article key={r.raffleId} aria-label={`Rifa ${r.code}`} className="space-y-3 rounded-xl border border-neutral-200 bg-white p-4">
            <h3 className="font-semibold">
              {r.name} <span className="font-normal text-neutral-500">· {r.code}</span>
            </h3>
            {r.tickets.length > 0 ? (
              <ul className="grid gap-1.5 text-sm" aria-label={`Boletos de ${r.code}`}>
                {r.tickets.map((t) => (
                  <li key={`${t.sign}-${t.number}`} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="min-w-28 font-medium tabular-nums">{ticketLabel(t.number, t.sign, r.digits)}</span>
                    <StatusBadge status={t.status} />
                    <span className="text-neutral-500">
                      Apartado: {fmt(t.reservedAt)}
                      {t.paidAt ? ` · Pagado: ${fmt(t.paidAt)}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            {r.proofs.length > 0 ? (
              <ul className="grid gap-1.5 border-t border-neutral-100 pt-3 text-sm" aria-label={`Comprobantes de ${r.code}`}>
                {r.proofs.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="font-medium">Comprobante</span>
                    <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-700">{PROOF_LABEL[p.status]}</span>
                    <span className="text-neutral-500">{fmt(p.createdAt)}</span>
                    {p.rejectReason ? <span className="text-red-700">Motivo: {p.rejectReason}</span> : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </article>
        ))
      )}
    </section>
  )
}
