import Link from 'next/link'
import { getTenant } from '@/lib/tenant'
import { getTenantConfig } from '@/lib/public-data'
import { formatPhone, normalizePhone } from '@/lib/domain/phone'
import { FacebookIcon, InstagramIcon } from './Icons'

export async function Footer() {
  const tenant = await getTenant()
  const { settings } = await getTenantConfig(tenant.id)
  const raw = tenant.primary_phone ? normalizePhone(tenant.primary_phone) : null
  const phone = raw ? formatPhone(raw, settings.phone_format) : null
  return (
    <footer className="mt-8 flex flex-col items-center gap-3 border-t-4 border-brand bg-neutral-50 px-4 pb-32 pt-8 text-center text-sm text-neutral-700">
      <p className="font-semibold text-brand-text">{tenant.name}</p>
      <div className="flex items-center gap-4">
        {tenant.facebook_id ? (
          <a href={`https://facebook.com/${tenant.facebook_id}`} target="_blank" rel="noopener noreferrer" aria-label="Facebook" className="text-brand-text">
            <FacebookIcon className="h-6 w-6" />
          </a>
        ) : null}
        {tenant.instagram_id ? (
          <a href={`https://instagram.com/${tenant.instagram_id}`} target="_blank" rel="noopener noreferrer" aria-label="Instagram" className="text-brand-text">
            <InstagramIcon className="h-6 w-6" />
          </a>
        ) : null}
      </div>
      {phone ? <p>{phone}</p> : null}
      <Link href="/aviso-privacidad" className="underline">
        Aviso de privacidad
      </Link>
    </footer>
  )
}
