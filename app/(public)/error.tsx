'use client' // Los error boundaries deben ser Client Components.

import Link from 'next/link'

type Props = {
  error: Error & { digest?: string }
  /** Next 16: vuelve a pedir y renderizar el segmento (recomendado para errores del servidor). */
  retry?: () => void
  /** Limpia el estado de error y re-renderiza sin volver a pedir datos. */
  reset: () => void
}

/** Error inesperado en una página pública: mensaje en español, reintento y regreso al inicio. */
export default function PublicError({ retry, reset }: Props) {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 px-4 py-10 text-center">
      <h1 className="text-2xl font-semibold text-brand-text">Algo salió mal</h1>
      <p className="text-sm text-neutral-600">Ocurrió un error al cargar esta página. Intenta de nuevo en un momento.</p>
      <button
        type="button"
        onClick={() => (retry ?? reset)()}
        className="rounded-xl border-2 border-brand bg-brand px-5 py-3 text-base font-bold uppercase text-brand-contrast"
      >
        REINTENTAR
      </button>
      <Link href="/" className="text-sm font-bold uppercase text-brand-text underline">
        VOLVER AL INICIO
      </Link>
    </main>
  )
}
