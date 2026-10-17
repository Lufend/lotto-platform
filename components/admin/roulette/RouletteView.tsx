'use client'

import { useId, useRef, useState, useSyncExternalStore, useTransition } from 'react'
import { ImagePlus, Loader2, Search, Trophy } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  clearWinner,
  lookupWinnerTicket,
  setWinner,
  spinRoulette,
  uploadWinnerImage,
  type LookupResult,
  type SpinResult,
} from '@/lib/admin/actions/roulette'
import { targetRotation, validWinnerKey } from '@/lib/domain/roulette-wheel'
import type { Holder, RouletteRaffle } from '@/lib/admin/roulette'
import { MESSAGES } from '@/lib/domain/messages'
import { formatNumber } from '@/lib/domain/opportunities'
import { formatPhone } from '@/lib/domain/phone'
import { SIGNS, signName } from '@/lib/domain/signs'
import { RouletteWheel } from '@/components/shared/RouletteWheel'

type PhoneFormat = 'north' | 'center'
type SpinOk = Extract<SpinResult, { ok: true }>
type LookupOk = Extract<LookupResult, { ok: true }> & { number: number; sign: number }

const MAX_BYTES = 4 * 1024 * 1024
const ACCEPT = 'image/jpeg,image/png,image/webp'
const SELECT_CLASS =
  'h-9 w-full rounded-lg border border-input bg-white px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'

const REDUCED = '(prefers-reduced-motion: reduce)'
function subscribeReduced(cb: () => void) {
  const mq = window.matchMedia(REDUCED)
  mq.addEventListener('change', cb)
  return () => mq.removeEventListener('change', cb)
}
const useReducedMotion = () =>
  useSyncExternalStore(subscribeReduced, () => window.matchMedia(REDUCED).matches, () => false)

const phoneText = (phone: string, format: PhoneFormat) => (/^\d{10}$/.test(phone) ? formatPhone(phone, format) : phone)

function label(number: number, sign: number, digits: number) {
  const s = signName(sign)
  return s ? `${formatNumber(number, digits)} · ${s}` : formatNumber(number, digits)
}

function HolderLines({
  holder,
  masked,
  contactDeleted,
  phoneFormat,
}: {
  holder: Holder
  masked?: string
  /** Solo si el giro ya no tiene contacto (`contact_id` null). */
  contactDeleted: boolean
  phoneFormat: PhoneFormat
}) {
  if (!holder) {
    if (contactDeleted) {
      return <p className="text-sm text-neutral-600">{masked ? `${masked} (contacto eliminado)` : 'Contacto eliminado'}</p>
    }
    // No se pudieron leer los datos completos (error de lectura): se muestra lo que hay, sin decir "eliminado".
    return (
      <p className="text-sm text-neutral-600">
        {masked ? `${masked} ` : ''}
        <span className="text-xs">(no se pudieron leer los datos del contacto)</span>
      </p>
    )
  }
  return (
    <div className="space-y-0.5">
      <p className="font-semibold">{holder.name}</p>
      <p className="text-sm tabular-nums text-neutral-600">{phoneText(holder.phone, phoneFormat)}</p>
    </div>
  )
}

/** Gira la ruleta, registra el ganador (por ruleta o por Lotería Nacional) y lo quita. */
export function RouletteView({ raffle, phoneFormat }: { raffle: RouletteRaffle; phoneFormat: PhoneFormat }) {
  const router = useRouter()
  const reducedMotion = useReducedMotion()
  const [rotation, setRotation] = useState(0)
  const [spinning, setSpinning] = useState(false)
  const [pendingSpin, setPendingSpin] = useState<SpinOk | null>(null)
  const [result, setResult] = useState<SpinOk | null>(null)
  const [spinError, setSpinError] = useState<string | null>(null)
  const [image, setImage] = useState<string | null>(raffle.winner_image)
  // Un indicador por acción: GIRAR solo gira con su giro; cada "Registrar" con el suyo.
  const [spinBusy, startSpin] = useTransition()
  const [registerBusy, startRegister] = useTransition()
  const [registering, setRegistering] = useState<'roulette' | 'lottery' | null>(null)

  const spin = () => {
    setSpinError(null)
    setResult(null)
    startSpin(async () => {
      let res: SpinResult
      try {
        res = await spinRoulette(raffle.id)
      } catch {
        res = { ok: false, error: MESSAGES.internal }
      }
      if (!res.ok) {
        setSpinError(res.error)
        return
      }
      setPendingSpin(res)
      setRotation((r) => targetRotation(r, res.number % 10))
      setSpinning(true)
    })
  }

  const settled = () => {
    setSpinning(false)
    setResult(pendingSpin)
    setPendingSpin(null)
    // El historial se actualiza al detenerse la rueda (no antes, para no adelantar el resultado).
    router.refresh()
  }

  const register = (number: number, sign: number, source: 'roulette' | 'lottery') => {
    setRegistering(source)
    startRegister(async () => {
      try {
        const res = await setWinner(raffle.id, number, sign, source, image)
        if (!res.ok) {
          toast.error(res.error)
          return
        }
        toast.success(`Ganador registrado: ${res.winnerTicket} — ${res.winnerName}`)
      } catch {
        toast.error(MESSAGES.internal)
      }
    })
  }

  const centerText = result && !spinning ? formatNumber(result.number, raffle.digits) : undefined
  const disabled = spinBusy || registerBusy || spinning
  const registeringFrom = registerBusy ? registering : null

  return (
    <div className="space-y-6">
      <CurrentWinner raffle={raffle} onCleared={() => setImage(null)} />

      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="spin-title" className="space-y-4 rounded-xl border border-neutral-200 bg-white p-5">
          <div>
            <h2 id="spin-title" className="text-lg font-semibold">
              Ruleta
            </h2>
            <p className="text-sm text-neutral-600">Elige al azar un boleto pagado de {raffle.code}. El resultado lo decide el servidor.</p>
          </div>
          <RouletteWheel rotation={rotation} spinning={spinning} reducedMotion={reducedMotion} onSettled={settled} center={centerText} />
          <div className="flex justify-center">
            <Button type="button" size="lg" className="h-11 px-8 text-base font-bold tracking-wide" onClick={spin} disabled={disabled}>
              {spinning || spinBusy ? <Loader2 className="animate-spin" aria-hidden /> : null}
              GIRAR
            </Button>
          </div>
          {spinError ? (
            <p role="alert" className="text-center text-sm font-medium text-red-700">
              {spinError}
            </p>
          ) : null}
          {result && !spinning ? (
            <div role="region" aria-label="Resultado del giro" className="space-y-3 rounded-lg border border-brand bg-brand-soft p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-neutral-600">
                Número elegido (entre {result.totalPaid} {result.totalPaid === 1 ? 'boleto pagado' : 'boletos pagados'})
              </p>
              <p className="text-3xl font-bold tabular-nums">{label(result.number, result.sign, raffle.digits)}</p>
              <HolderLines holder={result.holder} masked={result.holderMasked} contactDeleted={result.contactDeleted} phoneFormat={phoneFormat} />
              <Button type="button" onClick={() => register(result.number, result.sign, 'roulette')} disabled={disabled}>
                {registeringFrom === 'roulette' ? <Loader2 className="animate-spin" aria-hidden /> : <Trophy aria-hidden />}
                Registrar como ganador
              </Button>
            </div>
          ) : null}
        </section>

        <div className="space-y-6">
          <LotterySection
            raffle={raffle}
            phoneFormat={phoneFormat}
            disabled={disabled}
            registering={registeringFrom === 'lottery'}
            onRegister={(n, s) => register(n, s, 'lottery')}
          />
          <WinnerImage url={image} onChange={setImage} />
        </div>
      </div>
    </div>
  )
}

function CurrentWinner({ raffle, onCleared }: { raffle: RouletteRaffle; onCleared: () => void }) {
  const [open, setOpen] = useState(false)
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  if (!raffle.winner_ticket) {
    return (
      <p className="rounded-xl border border-dashed border-neutral-300 bg-white p-4 text-sm text-neutral-600">
        {raffle.code} todavía no tiene ganador registrado.
      </p>
    )
  }
  const confirm = () => {
    setError(null)
    start(async () => {
      try {
        const res = await clearWinner(raffle.id)
        if (!res.ok) {
          setError(res.error)
          return
        }
        setOpen(false)
        onCleared()
        toast.success('Ganador quitado.')
      } catch {
        setError(MESSAGES.internal)
      }
    })
  }
  return (
    <section aria-label="Ganador actual" className="flex flex-wrap items-center gap-4 rounded-xl border border-emerald-300 bg-emerald-50 p-4">
      {raffle.winner_image ? (
        // eslint-disable-next-line @next/next/no-img-element -- imagen en el almacenamiento público del cliente
        <img src={raffle.winner_image} alt="Imagen del ganador" className="size-16 rounded-lg border border-emerald-200 object-cover" />
      ) : (
        <Trophy className="size-8 text-emerald-700" aria-hidden />
      )}
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium uppercase tracking-wide text-emerald-800">Ganador de {raffle.code}</p>
        <p className="text-lg font-bold">
          <span className="tabular-nums">{raffle.winner_ticket}</span> — {raffle.winner_name}
        </p>
        <p className="text-xs text-neutral-600">Así se muestra en el sitio (nombre enmascarado).</p>
      </div>
      <Button type="button" variant="destructive" onClick={() => setOpen(true)}>
        Quitar ganador
      </Button>
      <Dialog open={open} onOpenChange={(v) => !pending && setOpen(v)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Quitar ganador</DialogTitle>
            <DialogDescription>
              Se quitará el ganador {raffle.winner_ticket} de {raffle.code} (número, nombre e imagen) y dejará de mostrarse en el sitio. El
              historial de giros se conserva.
            </DialogDescription>
          </DialogHeader>
          {error ? (
            <p role="alert" className="text-sm font-medium text-red-700">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              Cancelar
            </Button>
            <Button type="button" variant="destructive" onClick={confirm} disabled={pending}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              Quitar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}

function LotterySection({
  raffle,
  phoneFormat,
  disabled,
  registering,
  onRegister,
}: {
  raffle: RouletteRaffle
  phoneFormat: PhoneFormat
  disabled: boolean
  registering: boolean
  onRegister: (number: number, sign: number) => void
}) {
  const id = useId()
  const [number, setNumber] = useState('')
  const [sign, setSign] = useState(raffle.is_sign ? '' : '0')
  const [error, setError] = useState<string | null>(null)
  const [found, setFound] = useState<LookupOk | null>(null)
  const [pending, start] = useTransition()
  const last = raffle.start_from + raffle.total_tickets - 1

  const search = (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setFound(null)
    const n = /^\d{1,9}$/.test(number.trim()) ? Number(number.trim()) : NaN
    const s = Number(sign)
    if (!validWinnerKey(raffle, n, s)) {
      setError(
        raffle.is_sign && !sign
          ? 'Elige el signo.'
          : `Escribe un número entre ${formatNumber(raffle.start_from, raffle.digits)} y ${formatNumber(last, raffle.digits)}.`,
      )
      return
    }
    start(async () => {
      try {
        const res = await lookupWinnerTicket(raffle.id, n, s)
        if (!res.ok) {
          setError(res.error)
          return
        }
        setFound({ ...res, number: n, sign: s })
      } catch {
        setError(MESSAGES.internal)
      }
    })
  }

  return (
    <section aria-labelledby={`${id}-title`} className="space-y-4 rounded-xl border border-neutral-200 bg-white p-5">
      <div>
        <h2 id={`${id}-title`} className="text-lg font-semibold">
          Ganador por Lotería Nacional
        </h2>
        <p className="text-sm text-neutral-600">Escribe el número ganador del sorteo para buscar su boleto.</p>
      </div>
      <form onSubmit={search} className="flex flex-wrap items-end gap-3" noValidate>
        <div className="min-w-32 flex-1 space-y-1.5">
          <Label htmlFor={`${id}-number`}>Número ganador</Label>
          <Input
            id={`${id}-number`}
            inputMode="numeric"
            autoComplete="off"
            maxLength={9}
            value={number}
            onChange={(e) => {
              setNumber(e.target.value.replace(/\D/g, ''))
              setFound(null)
            }}
            placeholder={formatNumber(raffle.start_from, raffle.digits)}
            className="h-9 tabular-nums"
          />
        </div>
        {raffle.is_sign ? (
          <div className="min-w-32 flex-1 space-y-1.5">
            <Label htmlFor={`${id}-sign`}>Signo</Label>
            <select
              id={`${id}-sign`}
              className={SELECT_CLASS}
              value={sign}
              onChange={(e) => {
                setSign(e.target.value)
                setFound(null)
              }}
            >
              <option value="">Elige…</option>
              {SIGNS.map((s, i) => (
                <option key={s} value={i + 1}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <Button type="submit" variant="outline" className="h-9" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Search aria-hidden />}
          Buscar
        </Button>
      </form>
      {error ? (
        <p role="alert" className="text-sm font-medium text-red-700">
          {error}
        </p>
      ) : null}
      {found ? (
        <div role="region" aria-label="Boleto encontrado" className="space-y-3 rounded-lg border border-neutral-200 bg-neutral-50 p-4">
          <p className="text-2xl font-bold tabular-nums">{label(found.number, found.sign, raffle.digits)}</p>
          {found.status === 'paid' ? (
            <HolderLines holder={found.holder} contactDeleted={false} phoneFormat={phoneFormat} />
          ) : (
            <div className="space-y-0.5">
              <p className="font-semibold">Número no vendido</p>
              {found.status ? (
                <p className="text-xs text-neutral-600">Está apartado, pero no está pagado: se registra como no vendido.</p>
              ) : null}
            </div>
          )}
          <Button type="button" onClick={() => onRegister(found.number, found.sign)} disabled={disabled}>
            {registering ? <Loader2 className="animate-spin" aria-hidden /> : <Trophy aria-hidden />}
            Registrar
          </Button>
        </div>
      ) : null}
    </section>
  )
}

function WinnerImage({ url, onChange }: { url: string | null; onChange: (v: string | null) => void }) {
  const id = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [pending, start] = useTransition()

  const upload = (file: File) => {
    if (file.size > MAX_BYTES) {
      toast.error('El archivo es muy grande (máx 4 MB).')
      return
    }
    if (!ACCEPT.split(',').includes(file.type)) {
      toast.error('Sube una imagen JPG, PNG o WEBP.')
      return
    }
    start(async () => {
      const fd = new FormData()
      fd.set('file', file)
      try {
        const res = await uploadWinnerImage(fd)
        if (!res.ok) toast.error(res.error)
        else onChange(res.url)
      } catch {
        toast.error('No se pudo subir. Intenta de nuevo.')
      }
      if (inputRef.current) inputRef.current.value = ''
    })
  }

  return (
    <section aria-labelledby={`${id}-title`} className="space-y-3 rounded-xl border border-neutral-200 bg-white p-5">
      <div>
        <h2 id={`${id}-title`} className="text-lg font-semibold">
          Imagen del ganador
        </h2>
        <p className="text-sm text-neutral-600">Opcional. Se guarda junto con el ganador al pulsar “Registrar”.</p>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element -- imagen en el almacenamiento público del cliente
          <img src={url} alt="Imagen del ganador seleccionada" className="size-24 rounded-xl border border-neutral-200 object-cover" />
        ) : (
          <div className="flex size-24 items-center justify-center rounded-xl border border-dashed border-neutral-300 text-xs text-neutral-500">
            Sin imagen
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => inputRef.current?.click()} disabled={pending}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : <ImagePlus aria-hidden />}
            {pending ? 'Subiendo…' : url ? 'Cambiar imagen' : 'Subir imagen'}
          </Button>
          {url ? (
            <Button type="button" variant="ghost" onClick={() => onChange(null)} disabled={pending}>
              Quitar imagen
            </Button>
          ) : null}
        </div>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          aria-label="Subir imagen del ganador"
          className="sr-only"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) upload(f)
          }}
        />
      </div>
    </section>
  )
}
