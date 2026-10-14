'use client'

import { useEffect, useState } from 'react'

/** Pantalla de carga con logo girando; se oculta al cargar la página o a los 3 s. */
export function SplashLoader({ logoUrl, initial }: { logoUrl: string | null; initial: string }) {
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    const hide = () => setHidden(true)
    const timer = setTimeout(hide, 3000)
    if (document.readyState === 'complete') hide()
    else window.addEventListener('load', hide, { once: true })
    return () => {
      clearTimeout(timer)
      window.removeEventListener('load', hide)
    }
  }, [])
  if (hidden) return null
  return (
    <div role="status" aria-label="Cargando" className="splash fixed inset-0 z-50 flex items-center justify-center bg-white">
      {logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- logo en dominio externo configurable por cliente
        <img src={logoUrl} alt="" className="h-24 w-24 animate-spin rounded-full object-contain" />
      ) : (
        <div aria-hidden className="flex h-24 w-24 animate-spin items-center justify-center rounded-full bg-brand text-4xl font-semibold text-brand-contrast">
          {initial}
        </div>
      )}
    </div>
  )
}
