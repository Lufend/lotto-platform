import { getTenant } from '@/lib/tenant'
import { DEFAULT_BRAND, panelBrandText, themeVars } from '@/lib/theme'

/**
 * Tema del panel: claro siempre (fija `--background`/`--foreground` aunque el sistema esté en modo
 * oscuro) y color de marca del cliente para botones primarios y navegación activa. `--brand-text` del panel
 * exige 4.5:1 también sobre `--brand-soft` (navegación y pestañas activas, enlaces de texto normal).
 * Lee el cliente de la request: va dentro de `<Suspense>`.
 */
export async function AdminTheme() {
  const tenant = await getTenant()
  const brand = tenant.brand_color ?? DEFAULT_BRAND
  const vars = {
    '--background': '#ffffff',
    '--foreground': '#171717',
    ...themeVars(brand, tenant.invert_color),
    '--brand-text': panelBrandText(brand),
  }
  const css = `:root{${Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(';')}}`
  return <style>{css}</style>
}
