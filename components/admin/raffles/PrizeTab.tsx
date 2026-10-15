'use client'

import { useId, useMemo, useRef, useState, useTransition } from 'react'
import { ArrowDown, ArrowUp, GripVertical, ImagePlus, Loader2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { uploadRaffleImage } from '@/lib/admin/actions/raffles'
import { sanitizePrizeHtml } from '@/lib/prize-html'
import { TextAreaField } from './fields'
import type { TabProps } from './types'

const MAX_BYTES = 4 * 1024 * 1024
const ACCEPT = 'image/jpeg,image/png,image/webp'
const MAX_IMAGES = 20

/** Mueve el elemento `from` a la posición `to`. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return [...list]
  const out = [...list]
  const [item] = out.splice(from, 1)
  out.splice(to, 0, item)
  return out
}

async function upload(kind: 'prize' | 'ticket', file: File): Promise<string | null> {
  if (file.size > MAX_BYTES) {
    toast.error(`${file.name}: el archivo es muy grande (máx 4 MB).`)
    return null
  }
  if (!ACCEPT.split(',').includes(file.type)) {
    toast.error(`${file.name}: sube una imagen JPG, PNG o WEBP.`)
    return null
  }
  const fd = new FormData()
  fd.set('kind', kind)
  fd.set('file', file)
  try {
    const res = await uploadRaffleImage(fd)
    if (!res.ok) {
      toast.error(`${file.name}: ${res.error}`)
      return null
    }
    return res.url
  } catch {
    toast.error(`${file.name}: no se pudo subir. Intenta de nuevo.`)
    return null
  }
}

export function PrizeTab({ form, set, update, errors }: TabProps) {
  return (
    <div className="space-y-8">
      <PrizeImages
        images={form.prize_images}
        onChange={(v) => set('prize_images', v)}
        onAdd={(url) => update('prize_images', (prev) => [...prev, url])}
        error={errors.prize_images}
      />
      <TicketImage url={form.ticket_prize_image} onChange={(v) => set('ticket_prize_image', v)} error={errors.ticket_prize_image} />
      <PrizeHtmlEditor value={form.prize_html ?? ''} onChange={(v) => set('prize_html', v)} error={errors.prize_html} />
    </div>
  )
}

function PrizeImages({
  images,
  onChange,
  onAdd,
  error,
}: {
  images: string[]
  onChange: (v: string[]) => void
  onAdd: (url: string) => void
  error?: string
}) {
  const inputId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [pending, start] = useTransition()
  const [dragFrom, setDragFrom] = useState<number | null>(null)
  const [dragOver, setDragOver] = useState<number | null>(null)

  function addFiles(files: FileList | null) {
    const list = Array.from(files ?? []).slice(0, Math.max(0, MAX_IMAGES - images.length))
    if (files && files.length > list.length) toast.error(`Máximo ${MAX_IMAGES} imágenes del premio.`)
    if (list.length === 0) return
    start(async () => {
      for (const f of list) {
        const url = await upload('prize', f)
        // Se agrega sobre la lista vigente (pudo reordenarse mientras subía).
        if (url) onAdd(url)
      }
      if (inputRef.current) inputRef.current.value = ''
    })
  }

  return (
    <section aria-labelledby={`${inputId}-title`} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 id={`${inputId}-title`} className="text-sm font-semibold">
            Imágenes del premio
          </h3>
          <p className="text-xs text-neutral-500">JPG, PNG o WEBP de hasta 4 MB. Arrastra para cambiar el orden; la primera es la principal.</p>
        </div>
        <Button type="button" variant="outline" onClick={() => inputRef.current?.click()} disabled={pending || images.length >= MAX_IMAGES}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <ImagePlus aria-hidden />}
          {pending ? 'Subiendo…' : 'Subir imágenes'}
        </Button>
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept={ACCEPT}
          multiple
          aria-label="Subir imágenes del premio"
          className="sr-only"
          onChange={(e) => addFiles(e.target.files)}
        />
      </div>
      {error ? <p className="text-xs font-medium text-red-700">{error}</p> : null}
      {images.length === 0 ? (
        <p className="rounded-xl border border-dashed border-neutral-300 bg-white p-6 text-center text-sm text-neutral-500">
          Sin imágenes todavía.
        </p>
      ) : (
        <ol aria-label="Imágenes del premio" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {images.map((url, i) => (
            <li
              key={url}
              draggable
              onDragStart={(e) => {
                setDragFrom(i)
                e.dataTransfer.effectAllowed = 'move'
              }}
              onDragOver={(e) => {
                e.preventDefault()
                setDragOver(i)
              }}
              onDragLeave={() => setDragOver((o) => (o === i ? null : o))}
              onDrop={(e) => {
                e.preventDefault()
                if (dragFrom !== null) onChange(moveItem(images, dragFrom, i))
                setDragFrom(null)
                setDragOver(null)
              }}
              onDragEnd={() => {
                setDragFrom(null)
                setDragOver(null)
              }}
              className={`group relative overflow-hidden rounded-xl border bg-white ${
                dragOver === i && dragFrom !== i ? 'border-brand ring-2 ring-brand/40' : 'border-neutral-200'
              } ${dragFrom === i ? 'opacity-50' : ''}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- imagen en el almacenamiento público del cliente */}
              <img src={url} alt={`Imagen del premio ${i + 1}`} className="aspect-square w-full object-cover" draggable={false} />
              <div className="flex items-center justify-between gap-1 border-t border-neutral-100 px-2 py-1.5">
                <span className="flex items-center gap-1 text-xs text-neutral-500">
                  <GripVertical className="size-3.5 cursor-grab" aria-hidden />
                  {i === 0 ? 'Principal' : i + 1}
                </span>
                <span className="flex items-center gap-0.5">
                  <Button type="button" size="icon-xs" variant="ghost" aria-label={`Subir imagen ${i + 1}`} disabled={i === 0} onClick={() => onChange(moveItem(images, i, i - 1))}>
                    <ArrowUp aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label={`Bajar imagen ${i + 1}`}
                    disabled={i === images.length - 1}
                    onClick={() => onChange(moveItem(images, i, i + 1))}
                  >
                    <ArrowDown aria-hidden />
                  </Button>
                  <Button type="button" size="icon-xs" variant="ghost" aria-label={`Quitar imagen ${i + 1}`} onClick={() => onChange(images.filter((_, j) => j !== i))}>
                    <X aria-hidden />
                  </Button>
                </span>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

function TicketImage({ url, onChange, error }: { url: string | null; onChange: (v: string | null) => void; error?: string }) {
  const inputId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [pending, start] = useTransition()
  return (
    <section aria-labelledby={`${inputId}-title`} className="space-y-3">
      <div>
        <h3 id={`${inputId}-title`} className="text-sm font-semibold">
          Imagen del boleto
        </h3>
        <p className="text-xs text-neutral-500">Aparece en el boleto digital que descarga el participante.</p>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element -- imagen en el almacenamiento público del cliente
          <img src={url} alt="Imagen del boleto" className="size-28 rounded-xl border border-neutral-200 object-cover" />
        ) : (
          <div className="flex size-28 items-center justify-center rounded-xl border border-dashed border-neutral-300 bg-white text-xs text-neutral-500">
            Sin imagen
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => inputRef.current?.click()} disabled={pending}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : <ImagePlus aria-hidden />}
            {pending ? 'Subiendo…' : url ? 'Cambiar imagen' : 'Subir imagen'}
          </Button>
          {url ? (
            <Button type="button" variant="ghost" onClick={() => onChange(null)}>
              Quitar
            </Button>
          ) : null}
        </div>
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept={ACCEPT}
          aria-label="Subir imagen del boleto"
          className="sr-only"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (!f) return
            start(async () => {
              const u = await upload('ticket', f)
              if (u) onChange(u)
              if (inputRef.current) inputRef.current.value = ''
            })
          }}
        />
      </div>
      {error ? <p className="text-xs font-medium text-red-700">{error}</p> : null}
    </section>
  )
}

function PrizeHtmlEditor({ value, onChange, error }: { value: string; onChange: (v: string) => void; error?: string }) {
  const clean = useMemo(() => (value ? sanitizePrizeHtml(value) : ''), [value])
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <TextAreaField
        id="prize_html"
        label="Descripción del premio (HTML)"
        value={value}
        onChange={onChange}
        error={error}
        rows={10}
        maxLength={50000}
        hint="Permite p, br, b/strong, i/em, u, s, span, div, small, listas y h2–h4; de estilos solo color."
      />
      <div className="space-y-1.5">
        <p className="text-sm font-medium">Vista previa</p>
        <div
          aria-label="Vista previa de la descripción"
          className="min-h-40 rounded-xl border border-neutral-200 bg-white p-4"
        >
          {clean ? (
            <div
              className="flex flex-col gap-2 text-center text-base text-neutral-900 [&_h2]:text-xl [&_h2]:font-bold [&_h2]:uppercase [&_h3]:text-lg [&_h3]:font-bold [&_ol]:list-inside [&_ol]:list-decimal [&_ul]:list-inside [&_ul]:list-disc"
              dangerouslySetInnerHTML={{ __html: clean }}
            />
          ) : (
            <p className="text-sm text-neutral-500">Sin descripción.</p>
          )}
        </div>
      </div>
    </div>
  )
}
