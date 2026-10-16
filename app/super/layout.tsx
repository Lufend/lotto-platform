import type { Metadata } from 'next'
import { Toaster } from '@/components/ui/sonner'

export const metadata: Metadata = {
  title: { default: 'Plataforma', template: '%s · Plataforma' },
  robots: { index: false, follow: false },
}

/** Tema fijo de la plataforma (sin cliente): claro y con el color de marca por defecto de `globals.css`. */
const THEME = ':root{--background:#ffffff;--foreground:#171717}'

/**
 * Área de superadmin (`/super/**`, solo en `PLATFORM_DOMAIN`; en dominios de cliente el proxy responde 404).
 * Misma base visual que el panel (`.admin-theme`).
 */
export default function SuperLayout({ children }: LayoutProps<'/super'>) {
  return (
    <div className="admin-theme flex min-h-dvh flex-1 flex-col bg-neutral-50 text-neutral-900">
      <style>{THEME}</style>
      {children}
      <Toaster position="top-center" />
    </div>
  )
}
