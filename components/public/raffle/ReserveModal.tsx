'use client'

import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useId, useRef, useState, type RefObject } from 'react'
import { MESSAGES } from '@/lib/domain/messages'
import { formatNumber } from '@/lib/domain/opportunities'
import { normalizePhone } from '@/lib/domain/phone'
import type { ReserveResult as Result } from '@/lib/domain/reserve-ui'
import {
  isInternalPath,
  newIdempotencyKey,
  unpaidFor,
  unpaidText,
  type ContactLookup,
} from '@/lib/domain/reserve-ui'
import { SIGNS, signName } from '@/lib/domain/signs'
import type { Selection } from '@/lib/domain/selection'
import type { PayInfo } from './PayAndUpload'
import { ReserveResult, type ReserveNext } from './ReserveResult'

const AUTO_NEXT_MS = 1_500

export type ReserveRaffle = { id: string; code: string; digits: number; is_sign: boolean; is_free: boolean }

type Props = {
  raffle: ReserveRaffle
  selection: Selection
  sign: number
  allowedStates: readonly string[]
  source: 't' | 'f' | 'n' | 'v' | null
  showFolio: boolean
  pay: PayInfo
  /** Destino del foco al cerrar si el botón que abrió el modal ya no existe (tras apartar se va la barra). */
  fallbackFocus?: RefObject<HTMLElement | null>
  /** `reserved` = el servidor respondió con un resultado (hubo o no números apartados). */
  onClose: (reserved: boolean) => void
}

type Outcome = { result: Result; next: ReserveNext }
type Done = Outcome & { phone: string }

const field = 'rounded-xl border-2 border-neutral-300 bg-white px-3 py-2 text-base text-neutral-900 disabled:bg-neutral-100'
const label = 'flex flex-col gap-1 text-sm font-semibold uppercase'

/**
 * Modal de apartado (diálogo nativo): teléfono con búsqueda de contacto, nombre, apellido, estado y
 * signo; envía a /api/reserve con una llave de idempotencia por apertura y muestra el resultado. Si el
 * siguiente paso es pagar, la misma ventana muestra las cuentas y el cargador con el teléfono del apartado.
 */
export function ReserveModal({ raffle, selection, sign: initialSign, allowedStates, source, showFolio, pay, fallbackFocus, onClose }: Props) {
  const router = useRouter()
  const titleId = useId()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const phoneRef = useRef<HTMLInputElement>(null)
  // Una llave por apertura: los reintentos (tras un error) repiten la misma.
  const [idempotencyKey] = useState(newIdempotencyKey)

  const [phone, setPhone] = useState('')
  const [name, setName] = useState('')
  const [lastName, setLastName] = useState('')
  const [state, setState] = useState('')
  const [sign, setSign] = useState(initialSign)
  const [contact, setContact] = useState<{ phone: string; data: ContactLookup } | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [outcome, setOutcome] = useState<Done | null>(null)

  const inFlight = useRef(false)
  const lookupCtrl = useRef<AbortController | null>(null)
  const lookupCache = useRef(new Map<string, ContactLookup>())
  const autoTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const normalized = normalizePhone(phone)
  const known = contact && contact.phone === normalized ? contact.data : null
  const blocked = known?.blocked === true
  const unpaid = unpaidFor(known, raffle.code)

  // Ref (no estado) para que el cierre lea el resultado aunque el listener sea de un render previo.
  const reserved = useRef(false)
  const close = useCallback(() => {
    if (inFlight.current) return
    onClose(reserved.current)
  }, [onClose])

  // Abrir como modal, foco al teléfono, bloquear el scroll; al cerrar, devolver el foco al botón que lo abrió
  // o, si ya no está en la página (tras apartar se limpia la selección y se va la barra), a `fallbackFocus`.
  const fallbackRef = useRef(fallbackFocus)
  useEffect(() => {
    fallbackRef.current = fallbackFocus
  }, [fallbackFocus])
  useEffect(() => {
    const dlg = dialogRef.current
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    if (dlg && !dlg.open) dlg.showModal()
    phoneRef.current?.focus()
    return () => {
      document.body.style.overflow = prevOverflow
      if (dlg?.open) dlg.close()
      if (opener?.isConnected) opener.focus()
      else fallbackRef.current?.current?.focus()
    }
  }, [])

  // Escape: cerrar salvo mientras se envía (el cierre lo controla React, no el diálogo).
  // Si el navegador cierra el diálogo de todos modos (p. ej. un segundo Escape con `cancel` no
  // cancelable), `close` lo reabre mientras se envía o sincroniza el cierre con React.
  useEffect(() => {
    const dlg = dialogRef.current
    if (!dlg) return
    const onCancel = (e: Event) => {
      e.preventDefault()
      close()
    }
    const onNativeClose = () => {
      // El evento llega en una tarea posterior: si ya se reabrió (StrictMode), no hay nada que hacer.
      if (dlg.open) return
      if (inFlight.current) {
        dlg.showModal()
        return
      }
      close()
    }
    dlg.addEventListener('cancel', onCancel)
    dlg.addEventListener('close', onNativeClose)
    return () => {
      dlg.removeEventListener('cancel', onCancel)
      dlg.removeEventListener('close', onNativeClose)
    }
  }, [close])

  useEffect(
    () => () => {
      lookupCtrl.current?.abort()
      if (autoTimer.current) clearTimeout(autoTimer.current)
    },
    [],
  )

  const applyContact = useCallback((p: string, data: ContactLookup) => {
    setContact({ phone: p, data })
    // Solo se autollenan los campos vacíos.
    if (data.name) setName((v) => v || data.name!)
    if (data.last_name) setLastName((v) => v || data.last_name!)
    if (data.state && allowedStates.includes(data.state)) setState((v) => v || data.state!)
  }, [allowedStates])

  const onPhoneChange = (value: string) => {
    setPhone(value)
    setError(null)
    lookupCtrl.current?.abort()
    lookupCtrl.current = null
    const p = normalizePhone(value)
    if (!p) return
    const cached = lookupCache.current.get(p)
    if (cached) {
      applyContact(p, cached)
      return
    }
    const ac = new AbortController()
    lookupCtrl.current = ac
    void (async () => {
      try {
        // POST: el teléfono no viaja en la URL (logs/historial).
        const res = await fetch('/api/contact', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ phone: p }),
          cache: 'no-store',
          signal: ac.signal,
        })
        if (!res.ok) return
        const data = (await res.json()) as ContactLookup
        if (ac.signal.aborted) return
        lookupCache.current.set(p, data)
        applyContact(p, data)
      } catch {
        // Cancelada o sin red: el apartado funciona igual sin autollenado.
      }
    })()
  }

  const scheduleNext = (next: ReserveNext) => {
    if (next?.kind === 'redirect' && isInternalPath(next.url)) {
      autoTimer.current = setTimeout(() => router.push(next.url), AUTO_NEXT_MS)
    }
  }

  const onSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (inFlight.current || blocked) return
    if (!normalized) {
      setError('Escribe un teléfono de 10 dígitos.')
      phoneRef.current?.focus()
      return
    }
    inFlight.current = true
    setSubmitting(true)
    setError(null)
    try {
      const res = await fetch('/api/reserve', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          raffleId: raffle.id,
          phone: normalized,
          name: name.trim(),
          lastName: lastName.trim(),
          state,
          numbers: selection,
          sign: raffle.is_sign ? sign : null,
          source,
          idempotencyKey,
        }),
      })
      const body = (await res.json().catch(() => null)) as (Outcome & { error?: string; message?: string }) | null
      if (!res.ok || !body?.result) {
        setError(typeof body?.message === 'string' ? body.message : MESSAGES.internal)
        // Rifa cerrada: se muestra el aviso y se lleva a /cerrado.
        if (body?.error === 'closed') autoTimer.current = setTimeout(() => router.push('/cerrado'), AUTO_NEXT_MS)
        return
      }
      reserved.current = true
      setOutcome({ result: body.result, next: body.next ?? null, phone: normalized })
      scheduleNext(body.next ?? null)
    } catch {
      setError(MESSAGES.internal)
    } finally {
      inFlight.current = false
      setSubmitting(false)
    }
  }

  const fmt = (n: number) => formatNumber(n, raffle.digits)

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[488px] overflow-y-auto rounded-2xl bg-white p-0 text-neutral-900 shadow-2xl backdrop:bg-black/60"
    >
      <div className="flex flex-col gap-4 p-5">
        <div className="flex items-center gap-3">
          <h2 id={titleId} className="flex-1 text-lg font-bold uppercase">
            Apartar boletos
          </h2>
          <button
            type="button"
            aria-label="Cerrar"
            onClick={close}
            disabled={submitting}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-neutral-200 text-base font-bold disabled:opacity-50"
          >
            ✕
          </button>
        </div>

        {outcome ? (
          <ReserveResult
            result={outcome.result}
            next={outcome.next}
            raffle={raffle}
            pay={pay}
            phone={outcome.phone}
            digits={raffle.digits}
            isFree={raffle.is_free}
            showFolio={showFolio}
            onClose={close}
          />
        ) : (
          <form onSubmit={onSubmit} className="flex flex-col gap-3">
            <p className="text-sm">
              {selection.length === 1 ? 'Boleto' : 'Boletos'}:{' '}
              <span className="font-bold tabular-nums">{[...selection].sort((a, b) => a - b).map(fmt).join(', ')}</span>
            </p>

            <label className={label}>
              Teléfono
              <input
                ref={phoneRef}
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                required
                maxLength={20}
                value={phone}
                onChange={(e) => onPhoneChange(e.target.value)}
                disabled={submitting}
                placeholder="10 dígitos"
                className={field}
              />
            </label>

            {blocked ? (
              <p role="alert" className="rounded-xl bg-red-100 px-3 py-2 text-sm font-semibold text-red-900">
                {MESSAGES.blocked}
              </p>
            ) : null}
            {unpaid.length > 0 ? (
              <div role="status" className="rounded-xl bg-amber-100 px-3 py-2 text-sm text-amber-900">
                <p className="font-semibold">{unpaidText(unpaid.length)}</p>
                <p className="tabular-nums">
                  {unpaid
                    .map((u) => (raffle.is_sign && u.sign ? `${fmt(u.number)} ${signName(u.sign) ?? ''}`.trim() : fmt(u.number)))
                    .join(', ')}
                </p>
              </div>
            ) : null}

            <label className={label}>
              Nombre
              <input
                type="text"
                autoComplete="given-name"
                required
                maxLength={60}
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={submitting}
                className={`${field} uppercase`}
              />
            </label>
            <label className={label}>
              Apellido
              <input
                type="text"
                autoComplete="family-name"
                required
                maxLength={60}
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                disabled={submitting}
                className={`${field} uppercase`}
              />
            </label>
            <label className={label}>
              Estado
              <select required value={state} onChange={(e) => setState(e.target.value)} disabled={submitting} className={field}>
                <option value="" disabled>
                  Selecciona tu estado
                </option>
                {allowedStates.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            {raffle.is_sign ? (
              <label className={label}>
                Signo
                <select value={sign} onChange={(e) => setSign(Number(e.target.value))} disabled={submitting} className={`${field} normal-case`}>
                  {SIGNS.map((s, i) => (
                    <option key={s} value={i + 1}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

            {error ? (
              <p role="alert" className="rounded-xl bg-red-100 px-3 py-2 text-center text-sm font-semibold text-red-900">
                {error}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={submitting || blocked || selection.length === 0}
              aria-busy={submitting}
              className="flex items-center justify-center gap-2 rounded-xl border-2 border-brand bg-brand px-4 py-3 text-base font-bold uppercase text-brand-contrast disabled:opacity-60"
            >
              {submitting ? (
                <span aria-hidden className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
              ) : null}
              APARTAR
            </button>
          </form>
        )}
      </div>
    </dialog>
  )
}
