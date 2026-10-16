import type { ReactNode } from 'react'
import { getTenant } from '@/lib/tenant'
import { DEFAULT_BRAND, themeVars } from '@/lib/theme'
import { Header } from '@/components/public/Header'
import { Footer } from '@/components/public/Footer'
import { TrustBar } from '@/components/public/TrustBar'
import { WhatsAppFab } from '@/components/public/WhatsAppFab'
import { SplashLoader } from '@/components/public/SplashLoader'

/** Inyecta las variables CSS del tema del cliente en `:root` (spec §6.1). */
async function TenantTheme() {
  const tenant = await getTenant()
  const vars = themeVars(tenant.brand_color ?? DEFAULT_BRAND, tenant.invert_color)
  const css = `:root{${Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(';')}}`
  return <style>{css}</style>
}

async function Splash() {
  const tenant = await getTenant()
  return <SplashLoader logoUrl={tenant.logo_url} initial={tenant.name.slice(0, 1).toUpperCase()} />
}

/**
 * Marco del sitio público del cliente (tema, encabezado, pie, botón de WhatsApp). Lo usan el layout
 * `(public)` y la página 404 (`app/not-found.tsx`) cuando la request trae cliente. Va dentro de un
 * `<Suspense>` del llamador: lee el cliente de la request.
 */
export function PublicChrome({ children }: { children: ReactNode }) {
  return (
    <>
      <TenantTheme />
      <Splash />
      <Header />
      <div className="mx-auto flex w-full max-w-[520px] flex-1 flex-col pt-20">{children}</div>
      <Footer />
      <WhatsAppFab />
      <TrustBar />
    </>
  )
}
