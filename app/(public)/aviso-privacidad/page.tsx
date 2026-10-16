import { getTenant } from '@/lib/tenant'
import { PRIVACY_PROSE_CLASS, sanitizePrivacyHtml } from '@/lib/privacy-html'

/**
 * Sitio público: todo depende del cliente de la request y se lee en cada visita, así que la navegación espera al
 * servidor a propósito en lugar de transmitir un esqueleto (las páginas de rifa además responden 404/redirección
 * reales desde el render). Mismo criterio que el layout `(public)`; sin esto, `next dev` avisa "uncached data".
 */
export const instant = false

export default async function AvisoPrivacidadPage() {
  const tenant = await getTenant()
  const clean = tenant.privacy_notice_html ? sanitizePrivacyHtml(tenant.privacy_notice_html) : ''
  return (
    <main className="flex flex-1 flex-col gap-4 px-4 pb-6">
      <h1 className="text-center text-2xl font-bold uppercase text-brand-text">AVISO DE PRIVACIDAD</h1>
      {clean ? (
        <div
          className={PRIVACY_PROSE_CLASS}
          dangerouslySetInnerHTML={{ __html: clean }}
        />
      ) : (
        <p className="text-sm text-neutral-800">
          Este sitio es operado por {tenant.name}. Los datos que nos compartes (nombre, teléfono y estado) se usan únicamente para
          administrar tus boletos y contactarte sobre la rifa.
        </p>
      )}
    </main>
  )
}
