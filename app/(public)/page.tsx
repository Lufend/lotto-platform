import Link from 'next/link'
import { getTenant } from '@/lib/tenant'
import { getCovers, getTenantConfig, listPublicRaffles, pickCurrentRaffle } from '@/lib/public-data'
import { httpsUrlOrNull } from '@/lib/domain/url-params'
import { CoverCarousel } from '@/components/public/CoverCarousel'
import { Faq } from '@/components/public/Faq'
import { WhatsAppIcon, FacebookIcon, InstagramIcon } from '@/components/public/Icons'

const ctaClass =
  'block w-full rounded-xl border-2 border-brand bg-white px-4 py-4 text-center text-base font-bold uppercase text-brand shadow-sm'

/** Home del cliente: portadas, accesos a la rifa más reciente, preguntas frecuentes y contacto. */
export default async function HomePage() {
  const tenant = await getTenant()
  const [config, raffles, covers] = await Promise.all([
    getTenantConfig(tenant.id),
    listPublicRaffles(tenant.id),
    getCovers(tenant.id),
  ])
  const latest = pickCurrentRaffle(raffles)
  const byId = new Map(raffles.map((r) => [r.id, r.code]))
  const items = covers.map((c) => {
    const code = c.raffle_id ? byId.get(c.raffle_id) : undefined
    return { id: c.id, image_url: c.image_url, href: code ? `/${code}-lista` : null }
  })
  const channel = httpsUrlOrNull(tenant.whatsapp_channel_url)
  const hasContact = channel || tenant.facebook_id || tenant.instagram_id
  return (
    <main className="flex flex-1 flex-col gap-6 pb-4">
      <h1 className="px-4 text-center text-2xl font-semibold text-brand">{tenant.name}</h1>
      <CoverCarousel covers={items} />
      <div className="flex flex-col gap-3 px-4">
        {latest ? (
          <>
            <Link href={`/${latest.code}-lista`} className={ctaClass}>
              VER DISPONIBLES
            </Link>
            {config.settings.proof_upload_enabled ? (
              <Link href={`/${latest.code}-verificador`} className={ctaClass}>
                SUBE TU PAGO
              </Link>
            ) : null}
          </>
        ) : (
          <p className="text-center text-sm font-medium text-neutral-600">Pronto tendremos nuevas rifas</p>
        )}
      </div>
      <Faq items={tenant.faq} />
      <section aria-labelledby="contact-title" className="flex flex-col items-center gap-3 px-4">
        <h2 id="contact-title" className="text-lg font-bold uppercase text-brand">
          CONTÁCTANOS
        </h2>
        {hasContact ? (
          <div className="flex flex-wrap justify-center gap-3 text-sm font-semibold">
            {channel ? (
              <a href={channel} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 rounded-xl border border-brand px-3 py-2 text-brand">
                <WhatsAppIcon className="h-5 w-5" /> Canal de WhatsApp
              </a>
            ) : null}
            {tenant.facebook_id ? (
              <a href={`https://facebook.com/${tenant.facebook_id}`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 rounded-xl border border-brand px-3 py-2 text-brand">
                <FacebookIcon className="h-5 w-5" /> Facebook
              </a>
            ) : null}
            {tenant.instagram_id ? (
              <a href={`https://instagram.com/${tenant.instagram_id}`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 rounded-xl border border-brand px-3 py-2 text-brand">
                <InstagramIcon className="h-5 w-5" /> Instagram
              </a>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-neutral-600">Escríbenos por WhatsApp con el botón verde.</p>
        )}
      </section>
    </main>
  )
}
