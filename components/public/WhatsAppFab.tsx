import { getTenant } from '@/lib/tenant'
import { getRotationSellers } from '@/lib/public-data'
import { pickSeller } from '@/lib/domain/rotation'
import { waLink } from '@/lib/domain/phone'
import { WhatsAppIcon } from './Icons'

/** Botón flotante de WhatsApp: vendedor en rotación o teléfono principal; sin teléfono no se muestra. */
export async function WhatsAppFab() {
  const tenant = await getTenant()
  const phone = pickSeller(await getRotationSellers(tenant.id, null), new Date())?.phone ?? tenant.primary_phone
  if (!phone) return null
  return (
    <a
      href={waLink(phone, tenant.phone_country_code)}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="WhatsApp"
      className="wa-fab fixed bottom-24 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-[#25D366] text-white shadow-lg right-[max(1rem,calc((100vw-520px)/2+1rem))]"
    >
      <WhatsAppIcon className="h-8 w-8" />
    </a>
  )
}
