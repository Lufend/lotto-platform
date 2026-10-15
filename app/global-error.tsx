'use client' // Los error boundaries deben ser Client Components.

import Link from 'next/link'

type Props = {
  error: Error & { digest?: string }
  retry?: () => void
  reset: () => void
}

/** Respaldo mínimo si falla el layout raíz o el público (reemplaza el documento completo). */
export default function GlobalError({ retry, reset }: Props) {
  return (
    <html lang="es-MX">
      <body style={{ margin: 0, fontFamily: 'system-ui, sans-serif', background: '#ffffff', color: '#171717' }}>
        <title>Algo salió mal</title>
        <main
          style={{
            minHeight: '100dvh', display: 'flex', flexDirection: 'column', alignItems: 'center',
            justifyContent: 'center', gap: 16, padding: 16, textAlign: 'center',
          }}
        >
          <h1 style={{ fontSize: 24, fontWeight: 600, margin: 0 }}>Algo salió mal</h1>
          <p style={{ fontSize: 14, margin: 0 }}>Ocurrió un error inesperado. Intenta de nuevo en un momento.</p>
          <button
            type="button"
            onClick={() => (retry ?? reset)()}
            style={{ padding: '12px 20px', borderRadius: 12, border: '2px solid #171717', background: '#171717', color: '#ffffff', fontWeight: 700, fontSize: 16 }}
          >
            REINTENTAR
          </button>
          <Link href="/" style={{ fontSize: 14, fontWeight: 700, color: '#171717' }}>
            VOLVER AL INICIO
          </Link>
        </main>
      </body>
    </html>
  )
}
