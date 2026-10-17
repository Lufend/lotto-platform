'use client'

import { useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Field, TextAreaField, TextField } from '@/components/admin/raffles/fields'
import { moveItem } from '@/components/admin/raffles/PrizeTab'
import { saveContent } from '@/lib/admin/actions/tenant'
import { contentIssues, contentSchema } from '@/lib/admin/schemas'
import { MX_STATES } from '@/lib/domain/states'
import { PRIVACY_PROSE_CLASS, sanitizePrivacyHtml } from '@/lib/privacy-html'
import { SaveBar, Section, useSectionSave } from './shared'

const MAX_FAQ = 30

export type ContentFormValues = {
  phone_country_code: string
  primary_phone: string
  facebook_id: string
  instagram_id: string
  whatsapp_channel_url: string
  payment_warning_text: string
  faq: { q: string; a: string }[]
  privacy_notice_html: string
  allowed_states: string[]
}

export function ContentForm({ initial }: { initial: ContentFormValues }) {
  const [form, setForm] = useState<ContentFormValues>(initial)
  const [submitted, setSubmitted] = useState(false)
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set())
  const { pending, formError, serverErrors, save, clearServerError } = useSectionSave(saveContent)

  const clientErrors = useMemo(() => {
    const r = contentSchema.safeParse(form)
    return r.success ? {} : contentIssues(r.error)
  }, [form])
  const errors: Record<string, string> = { ...serverErrors }
  // Los errores por pregunta (`faq.N.*`) se resuelven aparte (`faqError`): "tocado" va por id estable, no por índice.
  for (const [k, v] of Object.entries(clientErrors)) if (!k.startsWith('faq.') && (submitted || touched.has(k))) errors[k] = v

  // Id estable por pregunta (sigue a la pregunta al moverla o borrar otra).
  const nextId = useRef(initial.faq.length)
  const [faqIds, setFaqIds] = useState<number[]>(() => initial.faq.map((_, i) => i))
  const faqError = (i: number, field: 'q' | 'a') => {
    const key = `faq.${i}.${field}`
    if (serverErrors[key]) return serverErrors[key]
    return submitted || touched.has(`faq#${faqIds[i]}.${field}`) ? clientErrors[key] : undefined
  }
  const setFaq = (items: ContentFormValues['faq'], ids: number[]) => {
    setFaqIds(ids)
    set('faq', items)
  }

  const set = <K extends keyof ContentFormValues>(key: K, value: ContentFormValues[K]) => {
    setForm((f) => ({ ...f, [key]: value }))
    clearServerError(key)
    // Los errores del servidor por pregunta (`faq.N.q`) dejan de corresponder al editar la lista.
    if (key === 'faq') for (const k of Object.keys(serverErrors)) if (k.startsWith('faq.')) clearServerError(k)
  }
  const touch = (key: string) => setTouched((t) => (t.has(key) ? t : new Set(t).add(key)))

  return (
    <form
      noValidate
      className="space-y-6 pb-24"
      onSubmit={(e) => {
        e.preventDefault()
        setSubmitted(true)
        save(form, clientErrors)
      }}
    >
      <Section title="Contacto" description="Teléfono principal del sitio (botón de WhatsApp y pagos).">
        <div className="grid gap-4 md:grid-cols-[10rem_1fr]">
          <TextField
            id="phone_country_code"
            label="Lada del país"
            value={form.phone_country_code}
            onChange={(v) => set('phone_country_code', v.replace(/\D/g, '').slice(0, 3))}
            onBlur={() => touch('phone_country_code')}
            error={errors.phone_country_code}
            maxLength={3}
            hint="México = 52."
          />
          <TextField
            id="primary_phone"
            label="Teléfono principal"
            value={form.primary_phone}
            onChange={(v) => set('primary_phone', v)}
            onBlur={() => touch('primary_phone')}
            error={errors.primary_phone}
            maxLength={20}
            placeholder="899 757 0034"
            hint="10 dígitos. Vacío = sin teléfono principal."
          />
        </div>
      </Section>

      <Section title="Redes sociales" description="Aparecen en el inicio y el pie de página del sitio.">
        <div className="grid gap-4 md:grid-cols-2">
          <TextField
            id="facebook_id"
            label="Facebook (usuario o id)"
            value={form.facebook_id}
            onChange={(v) => set('facebook_id', v)}
            onBlur={() => touch('facebook_id')}
            error={errors.facebook_id}
            maxLength={200}
            placeholder="rifasdemo"
            hint="Solo el usuario: de facebook.com/rifasdemo escribe rifasdemo."
          />
          <TextField
            id="instagram_id"
            label="Instagram (usuario)"
            value={form.instagram_id}
            onChange={(v) => set('instagram_id', v)}
            onBlur={() => {
              set('instagram_id', form.instagram_id.trim().replace(/^@+/, ''))
              touch('instagram_id')
            }}
            error={errors.instagram_id}
            maxLength={200}
            placeholder="rifasdemo"
            hint="Sin @ (se quita sola)."
          />
        </div>
        <TextField
          id="whatsapp_channel_url"
          label="Canal de WhatsApp"
          value={form.whatsapp_channel_url}
          onChange={(v) => set('whatsapp_channel_url', v)}
          onBlur={() => touch('whatsapp_channel_url')}
          error={errors.whatsapp_channel_url}
          maxLength={1000}
          placeholder="https://whatsapp.com/channel/…"
          hint="Enlace https del canal. Vacío = sin canal."
        />
      </Section>

      <Section title="Aviso de pago" description="Texto destacado en la página de métodos de pago.">
        <TextAreaField
          id="payment_warning_text"
          label="Aviso de pago"
          value={form.payment_warning_text}
          onChange={(v) => set('payment_warning_text', v)}
          error={errors.payment_warning_text}
          maxLength={2000}
          rows={3}
          hint="Vacío = sin aviso."
        />
      </Section>

      <FaqEditor
        items={form.faq}
        ids={faqIds}
        newId={() => nextId.current++}
        onChange={setFaq}
        onBlur={(id, field) => touch(`faq#${id}.${field}`)}
        error={errors.faq}
        itemError={faqError}
      />

      <PrivacyEditor value={form.privacy_notice_html} onChange={(v) => set('privacy_notice_html', v)} error={errors.privacy_notice_html} />

      <StatesPicker value={form.allowed_states} onChange={(v) => set('allowed_states', v)} error={errors.allowed_states} />

      <SaveBar pending={pending} formError={formError} />
    </form>
  )
}

function FaqEditor({
  items,
  ids,
  newId,
  onChange,
  onBlur,
  error,
  itemError,
}: {
  items: { q: string; a: string }[]
  /** Id estable de cada pregunta (misma posición que `items`). */
  ids: number[]
  newId: () => number
  onChange: (items: { q: string; a: string }[], ids: number[]) => void
  /** Marca como tocado un campo de la pregunta con ese id (su error se muestra desde entonces). */
  onBlur: (id: number, field: 'q' | 'a') => void
  error?: string
  /** Error visible del campo de la pregunta en la posición `i`. */
  itemError: (i: number, field: 'q' | 'a') => string | undefined
}) {
  const update = (i: number, patch: Partial<{ q: string; a: string }>) =>
    onChange(items.map((it, j) => (j === i ? { ...it, ...patch } : it)), ids)
  const move = (from: number, to: number) => onChange(moveItem(items, from, to), moveItem(ids, from, to))
  const remove = (i: number) => onChange(items.filter((_, j) => j !== i), ids.filter((_, j) => j !== i))
  return (
    <Section title="Preguntas frecuentes" description="Se muestran en el inicio del sitio, en este orden.">
      {error ? (
        <p role="alert" className="text-xs font-medium text-red-700">
          {error}
        </p>
      ) : null}
      {items.length === 0 ? (
        <p className="rounded-xl border border-dashed border-neutral-300 bg-white p-6 text-center text-sm text-neutral-500">Sin preguntas.</p>
      ) : (
        <ol aria-label="Preguntas frecuentes" className="space-y-3">
          {items.map((it, i) => (
            <li key={ids[i]} className="space-y-3 rounded-xl border border-neutral-200 bg-white p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-neutral-500">Pregunta {i + 1}</span>
                <div className="flex gap-1">
                  <Button type="button" variant="ghost" size="icon-sm" aria-label={`Subir pregunta ${i + 1}`} disabled={i === 0} onClick={() => move(i, i - 1)}>
                    <ArrowUp aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Bajar pregunta ${i + 1}`}
                    disabled={i === items.length - 1}
                    onClick={() => move(i, i + 1)}
                  >
                    <ArrowDown aria-hidden />
                  </Button>
                  <Button type="button" variant="ghost" size="icon-sm" aria-label={`Quitar pregunta ${i + 1}`} onClick={() => remove(i)}>
                    <Trash2 aria-hidden />
                  </Button>
                </div>
              </div>
              <TextField
                id={`faq-q-${i}`}
                label={`Texto de la pregunta ${i + 1}`}
                value={it.q}
                onChange={(v) => update(i, { q: v })}
                onBlur={() => onBlur(ids[i], 'q')}
                error={itemError(i, 'q')}
                maxLength={200}
              />
              <TextAreaField
                id={`faq-a-${i}`}
                label={`Respuesta ${i + 1}`}
                value={it.a}
                onChange={(v) => update(i, { a: v })}
                onBlur={() => onBlur(ids[i], 'a')}
                error={itemError(i, 'a')}
                maxLength={2000}
                rows={2}
              />
            </li>
          ))}
        </ol>
      )}
      <Button type="button" variant="outline" disabled={items.length >= MAX_FAQ} onClick={() => onChange([...items, { q: '', a: '' }], [...ids, newId()])}>
        <Plus aria-hidden />
        Agregar pregunta
      </Button>
    </Section>
  )
}

function PrivacyEditor({ value, onChange, error }: { value: string; onChange: (v: string) => void; error?: string }) {
  const clean = useMemo(() => (value.trim() ? sanitizePrivacyHtml(value) : ''), [value])
  return (
    <Section
      title="Aviso de privacidad"
      description="HTML básico: p, br, strong, em, u, ul, ol, li, h2, h3 y enlaces. Vacío = texto genérico con el nombre del sitio."
    >
      <div className="grid gap-4 lg:grid-cols-2">
        <Field id="privacy_notice_html" label="Aviso de privacidad (HTML)" error={error} className="min-w-0">
          <Textarea
            id="privacy_notice_html"
            rows={12}
            value={value}
            maxLength={50_000}
            onChange={(e) => onChange(e.target.value)}
            aria-invalid={error ? true : undefined}
            className="field-sizing-fixed min-h-48 bg-white font-mono text-xs"
          />
        </Field>
        <div className="min-w-0 space-y-1.5">
          <p className="text-sm font-medium">Vista previa</p>
          <div
            role="region"
            aria-label="Vista previa del aviso de privacidad"
            className="max-h-80 min-h-24 overflow-auto rounded-lg border border-neutral-200 bg-white p-3"
          >
            {clean ? (
              <div className={PRIVACY_PROSE_CLASS} dangerouslySetInnerHTML={{ __html: clean }} />
            ) : (
              <p className="text-sm text-neutral-500">Sin aviso personalizado.</p>
            )}
          </div>
        </div>
      </div>
    </Section>
  )
}

function StatesPicker({ value, onChange, error }: { value: string[]; onChange: (v: string[]) => void; error?: string }) {
  const all = value.length === 0
  const selected = new Set(value)
  const toggle = (state: string, on: boolean) => {
    // Desde "Todos": la primera casilla que se quita deja seleccionados los demás.
    const base = all ? new Set(MX_STATES) : new Set(selected)
    if (on) base.add(state)
    else base.delete(state)
    const next = MX_STATES.filter((s) => base.has(s))
    // Lista vacía significa "Todos": quitar el último estado no puede convertirse en "todos".
    if (next.length === 0) return
    onChange(next.length === MX_STATES.length ? [] : next)
  }
  return (
    <Section title="Estados permitidos" description="Estados que puede elegir quien aparta boletos. Todos = sin restricción.">
      {error ? <p className="text-xs font-medium text-red-700">{error}</p> : null}
      <div className="flex items-center gap-3">
        <Checkbox
          id="states-all"
          checked={all}
          onCheckedChange={(v) => {
            if (v === true) onChange([])
          }}
        />
        <Label htmlFor="states-all" className="font-semibold">
          Todos
        </Label>
        {!all ? <span className="text-xs text-neutral-500">{value.length} seleccionados</span> : null}
      </div>
      <fieldset>
        <legend className="sr-only">Estados</legend>
        <div className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
          {MX_STATES.map((s) => {
            const id = `state-${s.replace(/\s+/g, '-')}`
            return (
              <div key={s} className="flex items-center gap-2">
                <Checkbox id={id} checked={all || selected.has(s)} onCheckedChange={(v) => toggle(s, v === true)} />
                <Label htmlFor={id} className="text-xs font-normal">
                  {s}
                </Label>
              </div>
            )
          })}
        </div>
      </fieldset>
    </Section>
  )
}
