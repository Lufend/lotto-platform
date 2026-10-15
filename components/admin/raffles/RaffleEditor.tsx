'use client'

import { useMemo, useState, useTransition } from 'react'
import Link from 'next/link'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { saveRaffle } from '@/lib/admin/actions/raffles'
import { fieldErrors, raffleSchema, type RaffleField, type RaffleInput } from '@/lib/admin/schemas'
import { MESSAGES } from '@/lib/domain/messages'
import { utcToZonedLocal, zonedLocalToUtcIso, zoneLabel } from '@/lib/domain/dates'
import type { SellerOption } from '@/lib/admin/raffles'
import { CheckField, Field, LockedNotice, NumberField, SelectField, TextAreaField, TextField } from './fields'
import { PrizeTab } from './PrizeTab'
import { PricesTab } from './PricesTab'
import { OpportunitiesTab } from './OpportunitiesTab'
import { FIELD_TAB, TAB_LABELS, type FieldErrors, type Tab, type TabProps } from './types'
import { Input } from '@/components/ui/input'

const TABS = Object.keys(TAB_LABELS) as Tab[]

export function RaffleEditor({
  initial,
  hasTickets,
  sellers,
  timeZone,
  notice,
}: {
  initial: RaffleInput
  hasTickets: boolean
  sellers: SellerOption[]
  timeZone: string
  notice?: string | null
}) {
  const [form, setForm] = useState<RaffleInput>(initial)
  const [tab, setTab] = useState<Tab>('general')
  const [touched, setTouched] = useState<ReadonlySet<RaffleField>>(new Set())
  const [submitted, setSubmitted] = useState(false)
  const [serverErrors, setServerErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const isNew = !initial.id

  const clientErrors = useMemo<FieldErrors>(() => {
    const r = raffleSchema.safeParse(form)
    return r.success ? {} : fieldErrors(r.error)
  }, [form])

  const errors: FieldErrors = { ...serverErrors }
  for (const [k, v] of Object.entries(clientErrors) as [RaffleField, string][]) {
    if (submitted || touched.has(k)) errors[k] = v
  }

  const clearServerError = (key: RaffleField) =>
    setServerErrors((e) => {
      if (!(key in e)) return e
      const next = { ...e }
      delete next[key]
      return next
    })

  const tabProps: TabProps = {
    form,
    set: (key, value) => {
      setForm((f) => ({ ...f, [key]: value }))
      clearServerError(key)
    },
    update: (key, fn) => {
      setForm((f) => ({ ...f, [key]: fn(f[key]) }))
      clearServerError(key)
    },
    errors,
    touch: (key) => setTouched((t) => (t.has(key) ? t : new Set(t).add(key))),
    locked: hasTickets,
  }

  function firstErrorTab(errs: FieldErrors): Tab | null {
    const keys = Object.keys(errs) as RaffleField[]
    return TABS.find((t) => keys.some((k) => FIELD_TAB[k] === t)) ?? null
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSubmitted(true)
    setFormError(null)
    const parsed = raffleSchema.safeParse(form)
    if (!parsed.success) {
      const errs = fieldErrors(parsed.error)
      const t = firstErrorTab(errs)
      if (t) setTab(t)
      setFormError('Revisa los campos marcados.')
      return
    }
    start(async () => {
      let res: Awaited<ReturnType<typeof saveRaffle>>
      try {
        res = await saveRaffle(parsed.data)
      } catch (err) {
        // redirect() de la Server Action (rifa creada) se propaga como navegación.
        if (err && typeof err === 'object' && 'digest' in err) throw err
        setFormError(MESSAGES.internal)
        return
      }
      if (!res) return
      if (res.ok) {
        setServerErrors({})
        toast.success('Rifa guardada')
        return
      }
      setServerErrors(res.fieldErrors ?? {})
      setFormError(res.error)
      const t = firstErrorTab(res.fieldErrors ?? {})
      if (t) setTab(t)
    })
  }

  const errorTabs = new Set(Object.keys(errors).map((k) => FIELD_TAB[k as RaffleField]))

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-6 pb-24">
      {notice ? (
        <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {notice}
        </p>
      ) : null}
      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
        <div className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
          <TabsList variant="line" aria-label="Secciones de la rifa" className="gap-2 border-b border-neutral-200">
            {TABS.map((t) => (
              <TabsTrigger key={t} value={t} className="px-3 after:bg-brand data-[state=active]:font-semibold data-[state=active]:text-brand data-[state=active]:after:opacity-100">
                {TAB_LABELS[t]}
                {errorTabs.has(t) ? (
                  <span className="size-1.5 rounded-full bg-red-600" aria-label="con errores" role="img" />
                ) : null}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <div className="mt-4 rounded-xl border border-neutral-200 bg-neutral-50/50 p-4 md:p-6">
          <TabsContent value="general">
            <GeneralTab {...tabProps} timeZone={timeZone} />
          </TabsContent>
          <TabsContent value="premio">
            <PrizeTab {...tabProps} />
          </TabsContent>
          <TabsContent value="precios">
            <PricesTab {...tabProps} />
          </TabsContent>
          <TabsContent value="oportunidades">
            <OpportunitiesTab {...tabProps} />
          </TabsContent>
          <TabsContent value="opciones">
            <OptionsTab {...tabProps} sellers={sellers} />
          </TabsContent>
        </div>
      </Tabs>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-neutral-200 bg-white/95 backdrop-blur md:left-60">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-end gap-3 px-4 py-3 md:px-8">
          {formError ? (
            <p role="alert" className="mr-auto text-sm font-medium text-red-700">
              {formError}
            </p>
          ) : null}
          <Button asChild variant="ghost">
            <Link href="/admin/rifas">Volver</Link>
          </Button>
          <Button type="submit" disabled={pending} className="h-9 min-w-28">
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
            {pending ? 'Guardando…' : isNew ? 'Crear rifa' : 'Guardar'}
          </Button>
        </div>
      </div>
    </form>
  )
}

function GeneralTab({ form, set, errors, touch, locked, timeZone }: TabProps & { timeZone: string }) {
  const [drawLocal, setDrawLocal] = useState(() => utcToZonedLocal(form.draw_date, timeZone))
  const last = form.start_from + form.total_tickets - 1
  return (
    <div className="space-y-6">
      <div className="grid gap-4 md:grid-cols-3">
        <TextField
          id="code"
          label="Código"
          value={form.code}
          onChange={(v) => set('code', v)}
          onBlur={() => touch('code')}
          error={errors.code}
          maxLength={30}
          hint={form.code ? `Página pública: /${form.code}-lista` : 'Letras y números; se usa en la URL pública.'}
        />
        <TextField
          id="name"
          label="Nombre"
          value={form.name}
          onChange={(v) => set('name', v)}
          onBlur={() => touch('name')}
          error={errors.name}
          maxLength={100}
          hint="Nombre interno corto."
          className="md:col-span-2"
        />
      </div>
      <TextField
        id="title"
        label="Título"
        value={form.title}
        onChange={(v) => set('title', v)}
        onBlur={() => touch('title')}
        error={errors.title}
        maxLength={200}
        hint="Se muestra en el sitio público."
      />

      <fieldset className="space-y-3">
        <legend className="mb-1 text-sm font-semibold">Boletos</legend>
        {locked ? <LockedNotice>{MESSAGES.raffle_has_tickets}</LockedNotice> : null}
        <div className="grid gap-4 md:grid-cols-3">
          <NumberField
            id="total_tickets"
            label="Total de boletos"
            value={form.total_tickets}
            onChange={(v) => set('total_tickets', v ?? Number.NaN)}
            onBlur={() => touch('total_tickets')}
            error={errors.total_tickets}
            disabled={locked}
            min={1}
          />
          <NumberField
            id="digits"
            label="Dígitos"
            value={form.digits}
            onChange={(v) => set('digits', v ?? Number.NaN)}
            onBlur={() => touch('digits')}
            error={errors.digits}
            disabled={locked}
            min={1}
            hint={Number.isFinite(last) && last >= 0 ? `Último boleto: ${String(last).padStart(form.digits || 1, '0')}` : undefined}
          />
          <NumberField
            id="start_from"
            label="Inicio"
            value={form.start_from}
            onChange={(v) => set('start_from', v ?? Number.NaN)}
            onBlur={() => touch('start_from')}
            error={errors.start_from}
            disabled={locked}
            min={0}
            hint="Primer número (normalmente 0 o 1)."
          />
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="mb-1 text-sm font-semibold">Sorteo</legend>
        <div className="grid gap-4 md:grid-cols-2">
          <Field id="draw_date" label={`Fecha y hora del sorteo (${zoneLabel(timeZone)})`} error={errors.draw_date} hint="Vacío = sin fecha.">
            <Input
              id="draw_date"
              type="datetime-local"
              value={drawLocal}
              onChange={(e) => {
                const v = e.target.value
                setDrawLocal(v)
                set('draw_date', v ? (zonedLocalToUtcIso(v, timeZone) ?? 'invalida') : null)
              }}
              onBlur={() => touch('draw_date')}
              aria-invalid={errors.draw_date ? true : undefined}
              className="h-9 bg-white"
            />
          </Field>
          <SelectField
            id="date_mode"
            label="Cierre de ventas"
            value={form.date_mode}
            options={[
              { value: 'DATE', label: 'En la fecha del sorteo' },
              { value: 'SOLD_OUT', label: 'Hasta agotar boletos' },
            ]}
            onChange={(v) => set('date_mode', v)}
          />
        </div>
      </fieldset>

      <div className="grid gap-3 md:grid-cols-2">
        <CheckField
          id="is_active"
          label="Activa"
          checked={form.is_active}
          onChange={(v) => set('is_active', v)}
          hint="Desactívala para cerrar la rifa."
        />
        <CheckField
          id="is_ready_for_sale"
          label="A la venta"
          checked={form.is_ready_for_sale}
          onChange={(v) => set('is_ready_for_sale', v)}
          hint="Mientras no esté a la venta, la rifa queda oculta en el sitio."
        />
      </div>
    </div>
  )
}

function OptionsTab({ form, set, errors, touch, locked, sellers }: TabProps & { sellers: SellerOption[] }) {
  const toggleSeller = (id: string, on: boolean) =>
    set('seller_ids', on ? [...form.seller_ids, id] : form.seller_ids.filter((s) => s !== id))
  return (
    <div className="space-y-6">
      <div className="grid gap-4 md:grid-cols-2">
        <NumberField
          id="reservation_minutes"
          label="Minutos para pagar"
          value={form.reservation_minutes}
          nullable
          onChange={(v) => set('reservation_minutes', v)}
          onBlur={() => touch('reservation_minutes')}
          error={errors.reservation_minutes}
          min={1}
          hint="Vacío = usa el tiempo general del sitio."
        />
        <NumberField
          id="max_per_reservation"
          label="Máximo de boletos por apartado"
          value={form.max_per_reservation}
          onChange={(v) => set('max_per_reservation', v ?? Number.NaN)}
          onBlur={() => touch('max_per_reservation')}
          error={errors.max_per_reservation}
          min={1}
        />
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <CheckField id="show_taken" label="Mostrar boletos ocupados" checked={form.show_taken} onChange={(v) => set('show_taken', v)} />
        <CheckField
          id="is_sign"
          label="Por signo zodiacal"
          checked={form.is_sign}
          onChange={(v) => set('is_sign', v)}
          disabled={locked}
          error={errors.is_sign}
          hint={locked ? MESSAGES.raffle_has_tickets : 'Cada número se vende una vez por signo.'}
        />
        <CheckField
          id="is_free"
          label="Rifa gratis"
          checked={form.is_free}
          onChange={(v) => set('is_free', v)}
          hint="Un boleto por apartado, sin pago."
        />
        <CheckField
          id="free_redirect_whatsapp"
          label="Gratis: redirigir a WhatsApp"
          checked={form.free_redirect_whatsapp}
          onChange={(v) => set('free_redirect_whatsapp', v)}
          hint="Tras apartar gratis, abre WhatsApp con el vendedor."
        />
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">Vendedores asignados</legend>
        <p className="text-xs text-neutral-500">Sin vendedores asignados, la rifa usa la rotación general del sitio.</p>
        {errors.seller_ids ? <p className="text-xs font-medium text-red-700">{errors.seller_ids}</p> : null}
        {sellers.length === 0 ? (
          <p className="text-sm text-neutral-500">No hay vendedores registrados.</p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {sellers.map((s) => (
              <CheckField
                key={s.id}
                id={`seller-${s.id}`}
                label={s.name}
                checked={form.seller_ids.includes(s.id)}
                onChange={(v) => toggleSeller(s.id, v)}
                hint={s.in_rotation ? 'En rotación general' : undefined}
              />
            ))}
          </div>
        )}
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="text-sm font-semibold">Mensajes</legend>
        <div className="grid gap-4 md:grid-cols-2">
          <TextAreaField
            id="reserved_ticket_message"
            label="Mensaje del boleto apartado"
            value={form.reserved_ticket_message ?? ''}
            onChange={(v) => set('reserved_ticket_message', v)}
            error={errors.reserved_ticket_message}
            maxLength={2000}
          />
          <TextAreaField
            id="extra_message"
            label="Mensaje adicional"
            value={form.extra_message ?? ''}
            onChange={(v) => set('extra_message', v)}
            error={errors.extra_message}
            maxLength={2000}
          />
          <TextAreaField
            id="reminder_1"
            label="Recordatorio 1"
            value={form.reminder_1 ?? ''}
            onChange={(v) => set('reminder_1', v)}
            error={errors.reminder_1}
            maxLength={2000}
          />
          <TextAreaField
            id="reminder_2"
            label="Recordatorio 2"
            value={form.reminder_2 ?? ''}
            onChange={(v) => set('reminder_2', v)}
            error={errors.reminder_2}
            maxLength={2000}
          />
        </div>
      </fieldset>
    </div>
  )
}
