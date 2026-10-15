'use client'

import { Fragment, useMemo, useRef, useState, type ReactNode } from 'react'
import { RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { saveTemplates } from '@/lib/admin/actions/tenant'
import { TEMPLATE_MAX, issuesByKey, templatesSchema, type TemplatesInput } from '@/lib/admin/schemas'
import { DEFAULT_PAYMENT_CONFIRMED_TEMPLATE, buildPaymentConfirmedMessage } from '@/lib/admin/messages'
import { DEFAULT_RESERVATION_TEMPLATE, buildReservationMessage, type ReserveResult } from '@/lib/domain/reservation-message'
import { formatReservedAt } from '@/lib/domain/dates'
import { formatPhone } from '@/lib/domain/phone'
import type { PricePackage } from '@/lib/domain/pricing'
import type { TenantSettings } from '@/lib/tenant-settings'
import { SaveBar, Section, useSectionSave } from './shared'

type Keyword = { kw: string; help: string }

const RESERVATION_KEYWORDS: readonly Keyword[] = [
  { kw: 'ENTER', help: 'Salto de línea' },
  { kw: 'RAFFLE', help: 'Nombre de la rifa' },
  { kw: 'COMPLETENAME', help: 'Nombre completo de quien aparta' },
  { kw: 'CPHONE', help: 'Celular de quien aparta' },
  { kw: 'RESERVED', help: 'Boletos apartados (con folio, oportunidades y reemplazos)' },
  { kw: 'PRICES', help: 'Lista de precios de la rifa' },
  { kw: 'PAYMENTS', help: 'Enlace a los métodos de pago' },
  { kw: 'RESERDATE', help: 'Fecha del apartado (si está activada en Opciones)' },
  { kw: 'EXTRAMESSAGE', help: 'Mensaje adicional de la rifa' },
]

const PAYMENT_KEYWORDS: readonly Keyword[] = [
  { kw: 'ENTER', help: 'Salto de línea' },
  { kw: 'RAFFLE', help: 'Nombre de la rifa' },
  { kw: 'COMPLETENAME', help: 'Nombre completo' },
  { kw: 'NUMBERS', help: 'Boletos pagados' },
]

export type MessageSampleProps = {
  raffleName: string
  digits: number
  packages: PricePackage[]
  paymentsUrl: string
}

/** Fecha fija de ejemplo (evita diferencias entre servidor y navegador). */
const SAMPLE_DATE = new Date('2026-10-17T02:30:00Z')
const SAMPLE_NAME = 'Juan Pérez López'
const SAMPLE_PHONE = '8997570034'

const fit = (n: number, digits: number) => n % 10 ** Math.max(1, Math.min(digits, 9))

/** Apartado de ejemplo: 2 boletos, uno de ellos reemplazado porque ya estaba ocupado. */
function sampleResult(digits: number, total: number): ReserveResult {
  return {
    reservation_id: '00000000-0000-0000-0000-000000000000',
    folio: 'A1B2C3',
    ok: [fit(123, digits)],
    replaced: [{ original: fit(77, digits), replacement: fit(4521, digits) }],
    rejected: [],
    extra_numbers: {},
    total,
    currency: 'MXN',
    seller_phone: SAMPLE_PHONE,
    previous_unpaid: [],
  }
}

type Form = { reservation: string; payment_confirmed: string }

export function MessagesForm({
  initial,
  sample,
  settings,
}: {
  initial: TemplatesInput
  sample: MessageSampleProps
  settings: Pick<TenantSettings, 'show_folio' | 'phone_format' | 'reservation_date_timezone'>
}) {
  const [form, setForm] = useState<Form>({
    reservation: initial.reservation ?? DEFAULT_RESERVATION_TEMPLATE,
    payment_confirmed: initial.payment_confirmed ?? DEFAULT_PAYMENT_CONFIRMED_TEMPLATE,
  })
  const { pending, formError, serverErrors, save, clearServerError } = useSectionSave(saveTemplates)

  // Objeto completo para la RPC: conserva `reminder`; la predeterminada sin cambios no se guarda.
  const payload = useMemo<TemplatesInput>(() => {
    const out: TemplatesInput = {}
    if (initial.reminder !== undefined) out.reminder = initial.reminder
    if (form.reservation !== DEFAULT_RESERVATION_TEMPLATE) out.reservation = form.reservation
    if (form.payment_confirmed !== DEFAULT_PAYMENT_CONFIRMED_TEMPLATE) out.payment_confirmed = form.payment_confirmed
    return out
  }, [form, initial.reminder])

  const clientErrors = useMemo(() => {
    const r = templatesSchema.safeParse(form)
    return r.success ? {} : issuesByKey(r.error)
  }, [form])
  const errors = { ...clientErrors, ...serverErrors }
  if (serverErrors.templates) {
    errors.reservation ??= serverErrors.templates
  }

  const set = (key: keyof Form, value: string) => {
    setForm((f) => ({ ...f, [key]: value }))
    clearServerError(key)
    clearServerError('templates')
  }

  const reservationPreview = useMemo(() => {
    const total = sample.packages.find((p) => p.qty === 2)?.total ?? (sample.packages[0]?.total ?? 0) * 2
    return buildReservationMessage({
      template: form.reservation.trim() ? form.reservation : undefined,
      raffleName: sample.raffleName,
      digits: sample.digits,
      showFolio: settings.show_folio,
      result: sampleResult(sample.digits, total),
      fullName: SAMPLE_NAME,
      phone: formatPhone(SAMPLE_PHONE, settings.phone_format),
      sign: null,
      packages: sample.packages,
      paymentsUrl: sample.paymentsUrl,
      extraMessage: '',
      reservedAtLabel: settings.reservation_date_timezone ? formatReservedAt(SAMPLE_DATE, settings.reservation_date_timezone) : null,
    })
  }, [form.reservation, sample, settings])

  const paymentPreview = useMemo(
    () =>
      buildPaymentConfirmedMessage({
        template: form.payment_confirmed.trim() ? form.payment_confirmed : DEFAULT_PAYMENT_CONFIRMED_TEMPLATE,
        raffleName: sample.raffleName,
        fullName: SAMPLE_NAME,
        numbers: [fit(4521, sample.digits), fit(123, sample.digits)],
        digits: sample.digits,
      }),
    [form.payment_confirmed, sample],
  )

  return (
    <form
      noValidate
      className="space-y-6 pb-24"
      onSubmit={(e) => {
        e.preventDefault()
        save(payload, clientErrors)
      }}
    >
      <p className="text-sm text-neutral-600">
        Las palabras clave en MAYÚSCULAS se reemplazan al enviar el mensaje. La vista previa usa datos de ejemplo
        {sample.raffleName ? ` con la rifa ${sample.raffleName}` : ''}. Texto entre asteriscos (*así*) se ve en negritas en WhatsApp.
      </p>
      <TemplateEditor
        id="reservation"
        title="Mensaje de apartado"
        description="Lo envía quien aparta por WhatsApp al vendedor."
        value={form.reservation}
        onChange={(v) => set('reservation', v)}
        onReset={() => set('reservation', DEFAULT_RESERVATION_TEMPLATE)}
        keywords={RESERVATION_KEYWORDS}
        preview={reservationPreview}
        error={errors.reservation}
      />
      <TemplateEditor
        id="payment_confirmed"
        title="Mensaje de pago confirmado"
        description="Lo envía el panel al participante cuando se aprueba su pago."
        value={form.payment_confirmed}
        onChange={(v) => set('payment_confirmed', v)}
        onReset={() => set('payment_confirmed', DEFAULT_PAYMENT_CONFIRMED_TEMPLATE)}
        keywords={PAYMENT_KEYWORDS}
        preview={paymentPreview}
        error={errors.payment_confirmed}
      />
      <SaveBar pending={pending} formError={formError} />
    </form>
  )
}

function TemplateEditor({
  id,
  title,
  description,
  value,
  onChange,
  onReset,
  keywords,
  preview,
  error,
}: {
  id: string
  title: string
  description: string
  value: string
  onChange: (v: string) => void
  onReset: () => void
  keywords: readonly Keyword[]
  preview: string
  error?: string
}) {
  const ref = useRef<HTMLTextAreaElement>(null)

  /** Inserta la palabra clave donde está el cursor (o reemplaza la selección). */
  function insert(kw: string) {
    const el = ref.current
    const start = el?.selectionStart ?? value.length
    const end = el?.selectionEnd ?? value.length
    onChange(value.slice(0, start) + kw + value.slice(end))
    requestAnimationFrame(() => {
      if (!el) return
      el.focus()
      el.setSelectionRange(start + kw.length, start + kw.length)
    })
  }

  const over = value.length > TEMPLATE_MAX
  return (
    <Section title={title} description={description}>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor={id}>Plantilla</Label>
            <Button type="button" variant="ghost" size="sm" onClick={onReset} className="h-auto min-h-7 whitespace-normal text-left">
              <RotateCcw aria-hidden />
              Restablecer a la plantilla predeterminada
            </Button>
          </div>
          <div role="group" aria-label={`Palabras clave: ${title}`} className="flex flex-wrap gap-1.5">
            {keywords.map((k) => (
              <button
                key={k.kw}
                type="button"
                title={k.help}
                aria-label={`Insertar ${k.kw}: ${k.help}`}
                onClick={() => insert(k.kw)}
                className="rounded-md border border-neutral-300 bg-white px-2 py-0.5 font-mono text-[11px] text-neutral-700 hover:border-brand hover:text-brand"
              >
                {k.kw}
              </button>
            ))}
          </div>
          <Textarea
            ref={ref}
            id={id}
            rows={10}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            aria-invalid={error || over ? true : undefined}
            aria-describedby={`${id}-count`}
            className="field-sizing-fixed min-h-48 bg-white font-mono text-xs"
          />
          <div className="flex items-start justify-between gap-3">
            {error ? <p className="text-xs font-medium text-red-700">{error}</p> : <span />}
            <p id={`${id}-count`} className={`shrink-0 text-xs tabular-nums ${over ? 'font-semibold text-red-700' : 'text-neutral-500'}`}>
              {value.length.toLocaleString('es-MX')} / {TEMPLATE_MAX.toLocaleString('es-MX')}
            </p>
          </div>
        </div>
        <div className="min-w-0 space-y-2">
          <p className="text-sm font-medium">Vista previa</p>
          <div className="rounded-xl bg-[#e5ddd5] p-3">
            <div
              role="region"
              aria-label={`Vista previa: ${title}`}
              className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg rounded-tr-none bg-[#dcf8c6] px-3 py-2 text-sm text-neutral-900 shadow-sm"
            >
              <WhatsAppText text={preview} />
            </div>
          </div>
        </div>
      </div>
    </Section>
  )
}

/** Texto con formato de WhatsApp: *negritas* (sin interpretar HTML). */
function WhatsAppText({ text }: { text: string }) {
  const parts: ReactNode[] = []
  const re = /\*([^*\n]+)\*/g
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(text.slice(last, m.index))
    parts.push(<strong key={m.index}>{m[1]}</strong>)
    last = m.index + m[0].length
  }
  if (last < text.length) parts.push(text.slice(last))
  return (
    <>
      {parts.map((p, i) => (
        <Fragment key={i}>{p}</Fragment>
      ))}
    </>
  )
}
