import { getTenant } from '@/lib/tenant'
import { DEFAULT_BRAND, themeVars } from '@/lib/theme'

/**
 * Tema del panel: claro siempre (fija `--background`/`--foreground` aunque el sistema esté en modo
 * oscuro) y color de marca del cliente para botones primarios y navegación activa.
 * Lee el cliente de la request: va dentro de `<Suspense>`.
 */
export async function AdminTheme() {
  const tenant = await getTenant()
  const vars = { '--background': '#ffffff', '--foreground': '#171717', ...themeVars(tenant.brand_color ?? DEFAULT_BRAND, tenant.invert_color) }
  const css = `:root{${Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(';')}}`
  return <style>{css}</style>
}
