'use client'

import { useMemo, useState } from 'react'
import { CheckField, SelectField, TextField } from '@/components/admin/raffles/fields'
import { saveOptions } from '@/lib/admin/actions/tenant'
import { issuesByKey } from '@/lib/admin/schemas'
import { TIME_ZONE_OPTIONS, tenantSettingsWriteSchema, type TenantSettings } from '@/lib/tenant-settings'
import { SaveBar, Section, useSectionSave } from './shared'

type BoolKey = {
  [K in keyof TenantSettings]: TenantSettings[K] extends boolean ? K : never
}[keyof TenantSettings]

/** Etiqueta y ayuda de cada opción de sí/no, agrupadas por tema. */
const BOOL_GROUPS: readonly { title: string; items: readonly { key: BoolKey; label: string; hint: string }[] }[] = [
  {
    title: 'Sitio público',
    items: [
      { key: 'show_verified_badge', label: 'Mostrar insignia de verificado', hint: 'Palomita azul junto al logo del encabezado.' },
      { key: 'proof_upload_enabled', label: 'Permitir subir comprobantes', hint: 'Muestra "Sube tu pago" y el verificador acepta comprobantes.' },
      { key: 'roulette_public', label: 'Ruleta pública', hint: 'La página de ruleta de cada rifa queda visible al público (si no, no existe).' },
      { key: 'show_opportunities_in_machine', label: 'Oportunidades en la maquinita', hint: 'La maquinita de números al azar muestra también las oportunidades.' },
    ],
  },
  {
    title: 'Métodos de pago',
    items: [
      { key: 'show_whatsapp_in_payments', label: 'Mostrar WhatsApp en métodos de pago', hint: 'Botón para enviar el comprobante por WhatsApp.' },
      { key: 'rotate_phones_in_payments', label: 'Rotar teléfonos en métodos de pago', hint: 'Cada visita muestra el WhatsApp de un vendedor distinto (rotación).' },
    ],
  },
  {
    title: 'Apartado',
    items: [
      { key: 'replace_taken_numbers', label: 'Reemplazar números ocupados', hint: 'Si alguien más apartó un número al mismo tiempo, se asigna otro al azar en lugar de rechazarlo.' },
      { key: 'show_folio', label: 'Mostrar folio en el mensaje', hint: 'Agrega el folio del apartado al mensaje de WhatsApp.' },
      { key: 'include_previous_unpaid', label: 'Incluir boletos anteriores sin pagar', hint: 'El mensaje lista también los boletos apartados antes y aún no pagados.' },
      { key: 'hide_reservation_date_on_ticket', label: 'Ocultar fecha de apartado en el boleto', hint: 'El boleto digital no muestra cuándo se apartó.' },
      { key: 'source_aliases_enabled', label: 'Alias de origen', hint: 'Acepta enlaces como St245-lista (t, f, n, v) para saber de dónde llegan los apartados.' },
    ],
  },
]

const AFTER_RESERVE = [
  { value: 'whatsapp', label: 'WhatsApp', hint: 'Abre WhatsApp con el mensaje de apartado para el vendedor.' },
  { value: 'thank_you', label: 'Página de gracias', hint: 'Muestra una página de confirmación con los boletos.' },
  { value: 'ticket', label: 'Boleto', hint: 'Muestra el boleto digital apartado.' },
] as const

const PHONE_FORMATS = [
  { value: 'north', label: 'Norte', example: '(899) 757 0034' },
  { value: 'center', label: 'Centro', example: '(55) 12 34 56 78' },
] as const

const NO_DATE = '__none__'

export function OptionsForm({ initial }: { initial: TenantSettings }) {
  const [form, setForm] = useState<TenantSettings>(initial)
  const { pending, formError, serverErrors, save, clearServerError } = useSectionSave(saveOptions)

  const clientErrors = useMemo(() => {
    const r = tenantSettingsWriteSchema.safeParse(form)
    return r.success ? {} : issuesByKey(r.error)
  }, [form])
  const errors = { ...clientErrors, ...serverErrors }

  const set = <K extends keyof TenantSettings>(key: K, value: TenantSettings[K]) => {
    setForm((f) => ({ ...f, [key]: value }))
    clearServerError(key)
    clearServerError('settings')
  }

  // Una zona guardada válida pero fuera de la lista se sigue ofreciendo para no perderla.
  const tz = form.reservation_date_timezone
  const zoneOptions = [
    { value: NO_DATE, label: 'No mostrar fecha' },
    ...TIME_ZONE_OPTIONS,
    ...(tz && !TIME_ZONE_OPTIONS.some((o) => o.value === tz) ? [{ value: tz, label: tz }] : []),
  ]

  return (
    <form
      noValidate
      className="space-y-6 pb-24"
      onSubmit={(e) => {
        e.preventDefault()
        save(form, clientErrors)
      }}
    >
      {serverErrors.settings ? (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {serverErrors.settings}
        </p>
      ) : null}

      <Section title="Después de apartar" description="Qué ve la persona al terminar de apartar boletos.">
        <RadioGroup
          name="after_reserve"
          legend="Después de apartar"
          hideLegend
          value={form.after_reserve}
          options={AFTER_RESERVE.map((o) => ({ value: o.value, label: o.label, hint: o.hint }))}
          onChange={(v) => set('after_reserve', v as TenantSettings['after_reserve'])}
        />
      </Section>

      <Section title="Mensajes y boletos">
        <div className="grid gap-4 md:grid-cols-2">
          <RadioGroup
            name="phone_format"
            legend="Formato de teléfono"
            value={form.phone_format}
            options={PHONE_FORMATS.map((o) => ({ value: o.value, label: `${o.label}: ${o.example}`, hint: '' }))}
            onChange={(v) => set('phone_format', v as TenantSettings['phone_format'])}
          />
          <div className="space-y-4">
            <SelectField
              id="reservation_date_timezone"
              label="Fecha de apartado en el mensaje"
              value={tz ?? NO_DATE}
              options={zoneOptions}
              onChange={(v) => set('reservation_date_timezone', v === NO_DATE ? null : v)}
              error={errors.reservation_date_timezone}
              hint="Zona horaria con la que se escribe la fecha y hora del apartado."
            />
            <TextField
              id="unpaid_label"
              label="Etiqueta de boleto no pagado"
              value={form.unpaid_label}
              onChange={(v) => set('unpaid_label', v)}
              error={errors.unpaid_label}
              maxLength={60}
              hint='Se muestra en el boleto digital del verificador, p. ej. "NO PAGADO".'
            />
          </div>
        </div>
      </Section>

      {BOOL_GROUPS.map((g) => (
        <Section key={g.title} title={g.title}>
          <div className="grid gap-3 md:grid-cols-2">
            {g.items.map((it) => (
              <CheckField key={it.key} id={it.key} label={it.label} hint={it.hint} checked={form[it.key]} onChange={(v) => set(it.key, v)} />
            ))}
          </div>
        </Section>
      ))}

      <SaveBar pending={pending} formError={formError} />
    </form>
  )
}

function RadioGroup({
  name,
  legend,
  hideLegend = false,
  value,
  options,
  onChange,
}: {
  name: string
  legend: string
  hideLegend?: boolean
  value: string
  options: readonly { value: string; label: string; hint: string }[]
  onChange: (v: string) => void
}) {
  return (
    <fieldset className="space-y-2">
      <legend className={hideLegend ? 'sr-only' : 'mb-1 text-sm font-medium'}>{legend}</legend>
      <div className="grid gap-2">
        {options.map((o) => {
          const id = `${name}-${o.value}`
          return (
            <label
              key={o.value}
              htmlFor={id}
              className={`flex cursor-pointer items-start gap-3 rounded-lg border bg-white p-3 ${
                value === o.value ? 'border-brand ring-1 ring-brand' : 'border-neutral-200'
              }`}
            >
              <input
                id={id}
                type="radio"
                name={name}
                value={o.value}
                checked={value === o.value}
                onChange={() => onChange(o.value)}
                className="mt-0.5 size-4 accent-[var(--brand)]"
              />
              <span className="space-y-0.5">
                <span className="block text-sm font-medium leading-snug">{o.label}</span>
                {o.hint ? <span className="block text-xs text-neutral-500">{o.hint}</span> : null}
              </span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}
