'use client'

import { useMemo, useState, useTransition } from 'react'
import { Loader2, MessageCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { manualReserve } from '@/lib/admin/actions/tickets'
import { parseNumberList } from '@/lib/admin/number-list'
import { MESSAGES } from '@/lib/domain/messages'
import { formatNumber } from '@/lib/domain/opportunities'
import { SIGNS } from '@/lib/domain/signs'
import type { ReserveResult } from '@/lib/domain/reservation-message'
import { ContactFields, emptyContact } from './ContactFields'
import { FormError, FormField, SELECT_CLASS, type RaffleInfo } from './shared'

const list = (nums: number[], digits: number) => nums.map((n) => formatNumber(n, digits)).join(', ')

/** Apartado manual: números (lista o rangos), titular y signo → `admin_manual_reserve`. */
export function ManualReserveDialog({
  raffle,
  states,
  stateRequired,
  onClose,
}: {
  raffle: RaffleInfo
  states: readonly string[]
  stateRequired: boolean
  onClose: () => void
}) {
  const [pending, start] = useTransition()
  const [text, setText] = useState('')
  const [touched, setTouched] = useState(false)
  const [sign, setSign] = useState('')
  const [contact, setContact] = useState(emptyContact)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<{ result: ReserveResult; waUrl: string | null } | null>(null)

  const parsed = useMemo(() => parseNumberList(text, raffle), [text, raffle])
  const overMax = parsed.numbers.length > raffle.max_per_reservation
  const listError = parsed.errors[0] ?? (overMax ? `Esta rifa permite máximo ${raffle.max_per_reservation} números por apartado.` : null)

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    setTouched(true)
    setError(null)
    if (listError) return
    if (parsed.numbers.length === 0) {
      setError('Escribe al menos un número.')
      return
    }
    if (raffle.is_sign && !sign) {
      setError('Elige el signo.')
      return
    }
    start(async () => {
      try {
        const res = await manualReserve({
          raffleId: raffle.id,
          numbers: parsed.numbers,
          sign: raffle.is_sign ? Number(sign) : null,
          phone: contact.phone,
          name: contact.name,
          lastName: contact.lastName,
          state: contact.state,
          idempotencyKey: crypto.randomUUID(),
        })
        if (!res.ok) setError(res.error)
        else setDone({ result: res.result, waUrl: res.waUrl })
      } catch {
        setError(MESSAGES.internal)
      }
    })
  }

  const again = () => {
    setDone(null)
    setText('')
    setTouched(false)
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Apartado manual</DialogTitle>
          <DialogDescription>
            Rifa {raffle.code}. Números del {formatNumber(raffle.start_from, raffle.digits)} al{' '}
            {formatNumber(raffle.start_from + raffle.total_tickets - 1, raffle.digits)}.
          </DialogDescription>
        </DialogHeader>

        {done ? (
          <ResultView result={done.result} waUrl={done.waUrl} digits={raffle.digits} onAgain={again} onClose={onClose} />
        ) : (
          <form onSubmit={submit} className="grid gap-4">
            <FormField
              id="manual-numbers"
              label="Números"
              error={touched || parsed.errors.length ? listError : null}
              hint={
                parsed.numbers.length
                  ? `${parsed.numbers.length} ${parsed.numbers.length === 1 ? 'número' : 'números'}.`
                  : 'Separados por comas o espacios; rangos como 100-120.'
              }
            >
              <Textarea
                id="manual-numbers"
                rows={3}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onBlur={() => setTouched(true)}
                placeholder="1, 5, 100-120"
                className="bg-white font-mono"
              />
            </FormField>
            {raffle.is_sign ? (
              <FormField id="manual-sign" label="Signo">
                <select id="manual-sign" required value={sign} onChange={(e) => setSign(e.target.value)} className={SELECT_CLASS}>
                  <option value="">Elige…</option>
                  {SIGNS.map((s, i) => (
                    <option key={s} value={i + 1}>
                      {s}
                    </option>
                  ))}
                </select>
              </FormField>
            ) : null}
            <ContactFields idPrefix="manual" value={contact} onChange={setContact} states={states} stateRequired={stateRequired} />
            <FormError>{error}</FormError>
            <DialogFooter className="m-0 rounded-none border-0 bg-transparent p-0">
              <Button type="button" variant="outline" className="h-9" onClick={onClose} disabled={pending}>
                Cancelar
              </Button>
              <Button type="submit" className="h-9" disabled={pending}>
                {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
                Apartar
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

function ResultView({
  result,
  waUrl,
  digits,
  onAgain,
  onClose,
}: {
  result: ReserveResult
  waUrl: string | null
  digits: number
  onAgain: () => void
  onClose: () => void
}) {
  const nothing = result.ok.length + result.replaced.length === 0
  return (
    <div className="grid gap-3" role="status">
      <p className={`rounded-lg px-3 py-2 text-sm font-medium ${nothing ? 'bg-red-50 text-red-800' : 'bg-emerald-50 text-emerald-800'}`}>
        {nothing ? 'No se apartó ningún número.' : `Apartado${result.folio ? ` con folio ${result.folio}` : ''}.`}
      </p>
      <dl className="grid gap-2 text-sm">
        <div>
          <dt className="font-medium">Apartados ({result.ok.length})</dt>
          <dd className="font-mono text-neutral-700">{result.ok.length ? list(result.ok, digits) : '—'}</dd>
        </div>
        <div>
          <dt className="font-medium">Reemplazados ({result.replaced.length})</dt>
          <dd className="font-mono text-neutral-700">
            {result.replaced.length
              ? result.replaced.map((r) => `${formatNumber(r.original, digits)} → ${formatNumber(r.replacement, digits)}`).join(', ')
              : '—'}
          </dd>
        </div>
        <div>
          <dt className="font-medium">Rechazados ({result.rejected.length})</dt>
          <dd className="font-mono text-neutral-700">{result.rejected.length ? list(result.rejected, digits) : '—'}</dd>
        </div>
      </dl>
      <div className="flex flex-wrap justify-end gap-2 pt-2">
        {waUrl ? (
          <Button asChild variant="outline" className="h-9">
            <a href={waUrl} target="_blank" rel="noopener noreferrer">
              <MessageCircle aria-hidden /> Enviar por WhatsApp al cliente
            </a>
          </Button>
        ) : null}
        <Button type="button" variant="outline" className="h-9" onClick={onAgain}>
          Apartar otros
        </Button>
        <Button type="button" className="h-9" onClick={onClose}>
          Listo
        </Button>
      </div>
    </div>
  )
}
