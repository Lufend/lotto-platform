'use client'

import { useId, useRef, useState, type FormEvent } from 'react'
import { MESSAGES } from '@/lib/domain/messages'

const ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf'
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])
// Límite de cuerpo de las funciones de Vercel (~4.5 MB): el comprobante ya comprimido va hasta 4 MB.
const MAX_BYTES = 4 * 1024 * 1024

type Phase = 'idle' | 'preparing' | 'uploading' | 'error'

type Props = {
  raffleId: string
  phone: string
  /** Se llama tras una subida exitosa (el verificador muestra el aviso y repite la búsqueda). */
  onUploaded: () => void
}

/** Imágenes → JPG ≤ 2 MB / 1600 px (calidad 0.85); PDF tal cual. Devuelve un mensaje si no se puede subir. */
async function prepare(file: File): Promise<File | string> {
  let out: File = file
  if (IMAGE_TYPES.has(file.type)) {
    const { default: imageCompression } = await import('browser-image-compression')
    const blob = await imageCompression(file, {
      maxSizeMB: 2,
      maxWidthOrHeight: 1600,
      initialQuality: 0.85,
      fileType: 'image/jpeg',
      useWebWorker: true,
    })
    out = new File([blob], 'comprobante.jpg', { type: 'image/jpeg' })
  } else if (file.type !== 'application/pdf') {
    return MESSAGES.unsupported_type
  }
  if (out.size > MAX_BYTES) return MESSAGES.file_too_large
  return out
}

type UploadResult = { ok: true } | { ok: false; message: string }

function upload(form: FormData, onProgress: (pct: number) => void): Promise<UploadResult> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api/proofs')
    xhr.responseType = 'json'
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress(Math.min(100, Math.round((e.loaded / e.total) * 100)))
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100)
        resolve({ ok: true })
        return
      }
      // 413 puede venir de la plataforma (cuerpo no JSON): siempre el mensaje de archivo grande.
      if (xhr.status === 413) {
        resolve({ ok: false, message: MESSAGES.file_too_large })
        return
      }
      const body = xhr.response as { message?: unknown } | null
      resolve({ ok: false, message: typeof body?.message === 'string' ? body.message : MESSAGES.internal })
    }
    xhr.onerror = () => resolve({ ok: false, message: 'Sin conexión, intenta de nuevo.' })
    xhr.onabort = () => resolve({ ok: false, message: MESSAGES.internal })
    xhr.send(form)
  })
}

/** Sube el comprobante de pago del teléfono buscado con barra de progreso. */
export function ProofUploader({ raffleId, phone, onUploaded }: Props) {
  const titleId = useId()
  const inputId = useId()
  const [file, setFile] = useState<File | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState<string | null>(null)
  // Archivo ya comprimido: "REINTENTAR" no vuelve a comprimir.
  const prepared = useRef<{ source: File; ready: File } | null>(null)
  const busy = phase === 'preparing' || phase === 'uploading'

  async function send() {
    if (!file || busy) return
    setError(null)
    setProgress(0)
    let ready = prepared.current?.source === file ? prepared.current.ready : null
    if (!ready) {
      setPhase('preparing')
      let result: File | string
      try {
        result = await prepare(file)
      } catch {
        result = MESSAGES.unsupported_type
      }
      if (typeof result === 'string') {
        // Archivo no válido: no hay nada que reintentar, el usuario elige otro.
        setError(result)
        setPhase('idle')
        return
      }
      ready = result
      prepared.current = { source: file, ready }
    }
    setPhase('uploading')
    const form = new FormData()
    form.set('raffleId', raffleId)
    form.set('phone', phone)
    form.set('file', ready, ready.name)
    const res = await upload(form, setProgress)
    if (res.ok) {
      setPhase('idle')
      setFile(null)
      prepared.current = null
      onUploaded()
    } else {
      setError(res.message)
      setPhase('error')
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    void send()
  }

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3 rounded-2xl bg-brand-soft p-4">
      <h2 id={titleId} className="text-base font-bold uppercase">
        Subir comprobante de pago
      </h2>
      <form onSubmit={onSubmit} className="flex flex-col gap-3">
        <span id={`${inputId}-label`} className="text-sm font-semibold uppercase">
          Comprobante (imagen o PDF)
        </span>
        <div className="flex items-center gap-3">
          {/* Input nativo oculto (su texto viene en inglés); el label hace de botón en español. */}
          <input
            id={inputId}
            type="file"
            accept={ACCEPT}
            disabled={busy}
            aria-labelledby={`${inputId}-label`}
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null)
              setError(null)
              setPhase('idle')
            }}
            className="peer sr-only"
          />
          <label
            htmlFor={inputId}
            aria-hidden
            className="shrink-0 cursor-pointer rounded-xl border-2 border-brand bg-white px-3 py-2 text-sm font-bold uppercase text-brand-text peer-focus-visible:ring-2 peer-focus-visible:ring-brand peer-focus-visible:ring-offset-2 peer-disabled:cursor-not-allowed peer-disabled:opacity-60"
          >
            ELEGIR ARCHIVO
          </label>
          <span className="min-w-0 flex-1 truncate text-sm">{file ? file.name : 'Ningún archivo seleccionado'}</span>
        </div>
        {phase === 'preparing' ? <p className="text-sm">Preparando archivo…</p> : null}
        {phase === 'uploading' ? (
          <div className="flex flex-col gap-1">
            <div
              role="progressbar"
              aria-label="Progreso de subida"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress}
              className="h-3 w-full overflow-hidden rounded-full bg-white"
            >
              <div className="h-full bg-brand transition-[width]" style={{ width: `${progress}%` }} />
            </div>
            <p className="text-right text-xs font-semibold tabular-nums">{progress} %</p>
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="rounded-xl bg-red-100 px-3 py-2 text-center text-sm font-semibold text-red-900">
            {error}
          </p>
        ) : null}
        <button
          type="submit"
          disabled={!file || busy}
          className="flex items-center justify-center gap-2 rounded-xl border-2 border-brand bg-brand px-4 py-3 text-base font-bold uppercase text-brand-contrast disabled:opacity-60"
        >
          {busy ? <span aria-hidden className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : null}
          {phase === 'error' ? 'REINTENTAR' : 'SUBIR COMPROBANTE'}
        </button>
      </form>
    </section>
  )
}
