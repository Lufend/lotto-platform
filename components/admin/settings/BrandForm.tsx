'use client'

import { useMemo, useRef, useState, useTransition, type CSSProperties } from 'react'
import { ImagePlus, Loader2, TriangleAlert, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { CheckField, Field, TextField } from '@/components/admin/raffles/fields'
import { saveBrand, uploadLogo } from '@/lib/admin/actions/tenant'
import { HEX_COLOR_RE, brandSchemaFor, issuesByKey } from '@/lib/admin/schemas'
import { DEFAULT_BRAND, brandContrastWarning, themeVars } from '@/lib/theme'
import { SaveBar, Section, useSectionSave } from './shared'

const MAX_BYTES = 4 * 1024 * 1024
const ACCEPT = 'image/jpeg,image/png,image/webp'

type Brand = { name: string; logo_url: string | null; brand_color: string; invert_color: boolean }

export function BrandForm({ initial }: { initial: Brand }) {
  const [form, setForm] = useState<Brand>(initial)
  const [submitted, setSubmitted] = useState(false)
  const { pending, formError, serverErrors, save, clearServerError } = useSectionSave(saveBrand)
  // El logo ya guardado (aunque sea una URL antigua) no impide guardar: solo se valida uno nuevo.
  const [schema] = useState(() => brandSchemaFor(initial.logo_url))

  const clientErrors = useMemo(() => {
    const r = schema.safeParse(form)
    return r.success ? {} : issuesByKey(r.error)
  }, [form, schema])
  const validHex = HEX_COLOR_RE.test(form.brand_color.trim())
  const errors: Record<string, string> = { ...serverErrors }
  for (const [k, v] of Object.entries(clientErrors)) {
    // El color se valida al instante (salvo mientras está vacío); el resto al guardar.
    if (submitted || (k === 'brand_color' && form.brand_color.trim() !== '')) errors[k] = v
  }

  const set = <K extends keyof Brand>(key: K, value: Brand[K]) => {
    setForm((f) => ({ ...f, [key]: value }))
    clearServerError(key)
  }

  const color = validHex ? form.brand_color.trim().toUpperCase() : DEFAULT_BRAND
  const warning = validHex ? brandContrastWarning(color, form.invert_color) : null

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
      <Section title="Identidad">
        <TextField
          id="name"
          label="Nombre del sitio"
          value={form.name}
          onChange={(v) => set('name', v)}
          error={errors.name}
          maxLength={100}
          hint="Se muestra como título del sitio y en los mensajes."
        />
        <LogoField url={form.logo_url} name={form.name} onChange={(v) => set('logo_url', v)} error={errors.logo_url} />
      </Section>

      <Section title="Color de marca" description="Se usa en botones, bordes y títulos del sitio público y del panel.">
        <div className="grid gap-4 md:grid-cols-2">
          <Field id="brand_color" label="Color (hex)" error={errors.brand_color} hint="Por ejemplo #CB3C35.">
            <div className="flex items-center gap-2">
              <input
                type="color"
                aria-label="Selector de color"
                value={color.toLowerCase()}
                onChange={(e) => set('brand_color', e.target.value.toUpperCase())}
                className="h-9 w-12 shrink-0 cursor-pointer rounded-lg border border-input bg-white p-1"
              />
              <Input
                id="brand_color"
                value={form.brand_color}
                maxLength={7}
                spellCheck={false}
                onChange={(e) => set('brand_color', e.target.value)}
                aria-invalid={errors.brand_color ? true : undefined}
                aria-describedby={errors.brand_color ? 'brand_color-error' : 'brand_color-hint'}
                className="h-9 bg-white font-mono uppercase"
              />
            </div>
          </Field>
          <div className="space-y-3">
            <CheckField
              id="invert_color"
              label="Texto oscuro"
              checked={form.invert_color}
              onChange={(v) => set('invert_color', v)}
              hint="Para colores claros: el texto sobre el color de marca se ve en negro."
            />
          </div>
        </div>
        {warning ? (
          <p role="status" className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            {warning}
          </p>
        ) : null}
        <HeaderPreview name={form.name} logoUrl={form.logo_url} color={color} invert={form.invert_color} />
      </Section>

      <SaveBar pending={pending} formError={formError} />
    </form>
  )
}

function LogoField({
  url,
  name,
  onChange,
  error,
}: {
  url: string | null
  name: string
  onChange: (v: string | null) => void
  error?: string
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [pending, start] = useTransition()

  function upload(file: File | undefined) {
    if (!file) return
    if (file.size > MAX_BYTES) {
      toast.error('El archivo es muy grande (máx 4 MB).')
      return
    }
    if (!ACCEPT.split(',').includes(file.type)) {
      toast.error('Sube una imagen JPG, PNG o WEBP.')
      return
    }
    const fd = new FormData()
    fd.set('file', file)
    start(async () => {
      try {
        const res = await uploadLogo(fd)
        if (res.ok) onChange(res.url)
        else toast.error(res.error)
      } catch {
        toast.error('No se pudo subir el logo. Intenta de nuevo.')
      } finally {
        if (inputRef.current) inputRef.current.value = ''
      }
    })
  }

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">Logo</p>
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex size-16 items-center justify-center overflow-hidden rounded-full border border-neutral-200 bg-white">
          {url ? (
            // eslint-disable-next-line @next/next/no-img-element -- imagen del bucket público del cliente
            <img src={url} alt="Logo actual" className="size-full object-contain" />
          ) : (
            <span className="text-xl font-semibold text-neutral-400">{name.slice(0, 1).toUpperCase() || '?'}</span>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => inputRef.current?.click()} disabled={pending}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : <ImagePlus aria-hidden />}
            {pending ? 'Subiendo…' : url ? 'Cambiar logo' : 'Subir logo'}
          </Button>
          {url ? (
            <Button type="button" variant="ghost" onClick={() => onChange(null)} disabled={pending}>
              <X aria-hidden />
              Quitar logo
            </Button>
          ) : null}
        </div>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          aria-label="Archivo del logo"
          className="sr-only"
          onChange={(e) => upload(e.target.files?.[0])}
        />
      </div>
      {error ? (
        <p className="text-xs font-medium text-red-700">{error}</p>
      ) : (
        <p className="text-xs text-neutral-500">JPG, PNG o WEBP de hasta 4 MB, de preferencia cuadrado. Sin logo se muestra la inicial.</p>
      )}
    </div>
  )
}

/** Vista previa del encabezado público con el color y el logo del formulario. */
function HeaderPreview({ name, logoUrl, color, invert }: { name: string; logoUrl: string | null; color: string; invert: boolean }) {
  const vars = themeVars(color, invert) as CSSProperties
  return (
    <figure className="space-y-2">
      <figcaption className="text-xs font-medium text-neutral-500">Vista previa del encabezado</figcaption>
      <div style={vars} data-testid="header-preview" className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
        <div className="border-b-4 border-brand bg-white">
          <div className="mx-auto flex h-16 w-full max-w-[520px] items-center gap-3 px-4">
            <span className="flex-1 text-left text-xs font-bold uppercase leading-tight text-brand-text">MÉTODOS DE PAGO</span>
            <span className="relative shrink-0">
              {logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- imagen del bucket público del cliente
                <img src={logoUrl} alt="" className="size-12 rounded-full bg-white object-contain ring-1 ring-neutral-200" />
              ) : (
                <span className="flex size-12 items-center justify-center rounded-full bg-brand text-xl font-semibold text-brand-contrast">
                  {name.slice(0, 1).toUpperCase() || '?'}
                </span>
              )}
            </span>
            <span className="flex-1 text-right text-xs font-bold uppercase leading-tight text-brand-text">SUBE TU PAGO</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3 p-4">
          <span className="rounded-xl bg-brand px-4 py-2 text-sm font-bold uppercase text-brand-contrast">APARTAR BOLETOS</span>
          <span className="rounded-xl border border-brand px-4 py-2 text-sm font-bold uppercase text-brand-text">VER LISTA</span>
          <span className="text-lg font-bold uppercase text-brand-text">{name || 'Tu sitio'}</span>
        </div>
      </div>
    </figure>
  )
}
