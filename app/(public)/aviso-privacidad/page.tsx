import DOMPurify from 'isomorphic-dompurify'
import { getTenant } from '@/lib/tenant'

function sanitize(html: string): string {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ['p', 'br', 'strong', 'em', 'b', 'i', 'u', 'ul', 'ol', 'li', 'h2', 'h3', 'a'],
    ALLOWED_ATTR: ['href'],
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:)/i,
  })
}

export default async function AvisoPrivacidadPage() {
  const tenant = await getTenant()
  const clean = tenant.privacy_notice_html ? sanitize(tenant.privacy_notice_html).trim() : ''
  return (
    <main className="flex flex-1 flex-col gap-4 px-4 pb-6">
      <h1 className="text-center text-2xl font-bold uppercase text-brand">AVISO DE PRIVACIDAD</h1>
      {clean ? (
        <div
          className="flex flex-col gap-3 text-sm text-neutral-800 [&_a]:text-brand [&_a]:underline [&_h2]:text-lg [&_h2]:font-bold [&_h3]:font-bold [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5"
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
