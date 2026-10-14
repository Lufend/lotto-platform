import { Suspense } from 'react'
import type { Metadata, Viewport } from 'next'
import { getTenant } from '@/lib/tenant'
import { DEFAULT_BRAND, themeVars } from '@/lib/theme'

/**
 * Todo el sitio público depende del Host (x-tenant-id), así que es request-time por naturaleza.
 * `theme-color` sale de `generateViewport()` con datos de runtime; con Cache Components eso
 * bloquea el prerender, y la opción documentada para un segmento es `instant = false`
 * (docs: generate-viewport → "With Cache Components"). Rutas fuera de (public) siguen estáticas.
 */
export const instant = false

/** `<title>` = nombre del cliente (resuelto en request time a partir de `x-tenant-id`). */
export async function generateMetadata(): Promise<Metadata> {
  const tenant = await getTenant()
  return { title: tenant.name }
}

/** `<meta name="theme-color">` = color de marca del cliente. */
export async function generateViewport(): Promise<Viewport> {
  const tenant = await getTenant()
  return { themeColor: themeVars(tenant.brand_color ?? DEFAULT_BRAND, tenant.invert_color)['--brand'] }
}

/** Inyecta las variables CSS del tema del cliente en `:root` (spec §6.1). */
async function TenantTheme() {
  const tenant = await getTenant()
  const vars = themeVars(tenant.brand_color ?? DEFAULT_BRAND, tenant.invert_color)
  const css = `:root{${Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(';')}}`
  return <style>{css}</style>
}

export default function PublicLayout({ children }: LayoutProps<'/'>) {
  return (
    <Suspense fallback={null}>
      <TenantTheme />
      <div className="mx-auto flex w-full max-w-[520px] flex-1 flex-col">{children}</div>
    </Suspense>
  )
}
