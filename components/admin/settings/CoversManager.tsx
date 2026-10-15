'use client'

import { useRef, useState } from 'react'
import { ImagePlus, Loader2, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { createCover, deleteCover, reorderCovers, setCoverRaffle } from '@/lib/admin/actions/covers'
import type { CoverRow, RaffleOption } from '@/lib/admin/settings-lists'
import { ConfirmDialog, EmptyList, ListItem, ReorderButtons, useListAction } from './list-shared'

const MAX_BYTES = 4 * 1024 * 1024
const ACCEPT = 'image/jpeg,image/png,image/webp'
const SELECT_CLASS =
  'h-9 w-full rounded-lg border border-input bg-white px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'

function RaffleSelect({
  id,
  label,
  value,
  raffles,
  onChange,
  disabled,
}: {
  id: string
  label: string
  value: string
  raffles: RaffleOption[]
  onChange: (v: string) => void
  disabled?: boolean
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={SELECT_CLASS}>
        <option value="">Sin enlace</option>
        {raffles.map((r) => (
          <option key={r.id} value={r.id}>
            {r.code} · {r.name}
          </option>
        ))}
      </select>
    </div>
  )
}

export function CoversManager({ covers, raffles }: { covers: CoverRow[]; raffles: RaffleOption[] }) {
  const [newRaffle, setNewRaffle] = useState('')
  const [deleting, setDeleting] = useState<CoverRow | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const upload = useListAction()
  const { pending, run } = useListAction()
  const ids = covers.map((c) => c.id)
  const raffleLabel = (id: string | null) => {
    const r = raffles.find((x) => x.id === id)
    return r ? r.code : 'sin enlace'
  }

  function onFile(file: File | undefined) {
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
    fd.set('raffle_id', newRaffle)
    upload.run(() => createCover(fd), 'Portada agregada', (res) => {
      if (inputRef.current) inputRef.current.value = ''
      if (!res.ok) toast.error(res.error)
    })
  }

  return (
    <div className="space-y-4">
      <section className="space-y-3 rounded-xl border border-neutral-200 bg-neutral-50/50 p-4 md:p-6">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold">Agregar portada</h2>
          <p className="text-xs text-neutral-500">
            Imagen del carrusel de la página principal. JPG, PNG o WEBP de hasta 4 MB, de preferencia horizontal. Si la enlazas a
            una rifa, al tocarla se abre esa rifa.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-full sm:w-72">
            <RaffleSelect id="new-cover-raffle" label="Rifa enlazada" value={newRaffle} raffles={raffles} onChange={setNewRaffle} />
          </div>
          <Button type="button" onClick={() => inputRef.current?.click()} disabled={upload.pending}>
            {upload.pending ? <Loader2 className="animate-spin" aria-hidden /> : <ImagePlus aria-hidden />}
            {upload.pending ? 'Subiendo…' : 'Subir portada'}
          </Button>
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPT}
            aria-label="Archivo de la portada"
            className="sr-only"
            onChange={(e) => onFile(e.target.files?.[0])}
          />
        </div>
      </section>

      {covers.length === 0 ? (
        <EmptyList>Aún no hay portadas.</EmptyList>
      ) : (
        <ul className="space-y-2" aria-label="Portadas">
          {covers.map((c, i) => (
            <ListItem key={c.id} testId={`cover-${c.id}`}>
              <ReorderButtons
                ids={ids}
                index={i}
                label={`portada ${i + 1}`}
                disabled={pending}
                onReorder={(next) => run(() => reorderCovers(next))}
              />
              {/* eslint-disable-next-line @next/next/no-img-element -- imagen del bucket público del cliente */}
              <img src={c.image_url} alt={`Portada ${i + 1}`} className="h-16 w-28 rounded-lg border border-neutral-200 object-cover" />
              <div className="min-w-48 flex-1">
                <RaffleSelect
                  id={`cover-raffle-${c.id}`}
                  label={`Rifa enlazada (portada ${i + 1})`}
                  value={c.raffle_id ?? ''}
                  raffles={raffles}
                  disabled={pending}
                  onChange={(v) => run(() => setCoverRaffle(c.id, v || null), v ? `Enlazada a ${raffleLabel(v)}` : 'Portada sin enlace')}
                />
              </div>
              <Button type="button" variant="ghost" size="sm" aria-label={`Borrar portada ${i + 1}`} onClick={() => setDeleting(c)}>
                <Trash2 aria-hidden />
                Borrar
              </Button>
            </ListItem>
          ))}
        </ul>
      )}

      {deleting ? (
        <ConfirmDialog
          title="Borrar portada"
          description="La imagen se quitará del carrusel de la página principal."
          confirmLabel="Borrar"
          successMessage="Portada borrada"
          onConfirm={() => deleteCover(deleting.id)}
          onClose={() => setDeleting(null)}
        />
      ) : null}
    </div>
  )
}
