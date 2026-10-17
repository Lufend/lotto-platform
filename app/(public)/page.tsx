import Link from 'next/link'
import { getTenant } from '@/lib/tenant'
import { getCovers, getTenantConfig, isRaffleClosed, listPublicRaffles, listWinners, pickOpenRaffle, type PublicRaffle } from '@/lib/public-data'
import { httpsUrlOrNull } from '@/lib/domain/url-params'
import { CoverCarousel, type CoverItem } from '@/components/public/CoverCarousel'
import { Faq } from '@/components/public/Faq'
import { Winners } from '@/components/public/Winners'
import { WhatsAppIcon, FacebookIcon, InstagramIcon } from '@/components/public/Icons'
import { raffleDateText } from '@/components/public/raffle/RaffleInfo'

/**
 * Sitio público: todo depende del cliente de la request y se lee en cada visita, así que la navegación espera al
 * servidor a propósito en lugar de transmitir un esqueleto (las páginas de rifa además responden 404/redirección
 * reales desde el render). Mismo criterio que el layout `(public)`; sin esto, `next dev` avisa "uncached data".
 */
export const instant = false

const ctaClass =
  'block w-full rounded-xl border-2 border-brand bg-white px-4 py-4 text-center text-base font-bold uppercase text-brand-text shadow-sm'

const cardCtaClass =
  'block w-full rounded-xl border-2 border-brand bg-white px-4 py-3 text-center text-sm font-bold uppercase text-brand-text shadow-sm'

/** Tarjeta de una rifa activa (inicio con dos o más): portada con su botón, título, fecha y accesos. */
function RaffleCard({ raffle, covers, proofUpload }: { raffle: PublicRaffle; covers: CoverItem[]; proofUpload: boolean }) {
  const titleId = `raffle-card-${raffle.id}`
  const date = raffleDateText(raffle)
  return (
    <article aria-labelledby={titleId} className="flex flex-col gap-3 rounded-2xl border-2 border-brand/30 bg-white p-3 shadow-sm">
      <CoverCarousel covers={covers} className="" />
      <div className="flex flex-col gap-1 text-center">
        <h2 id={titleId} className="text-xl font-extrabold uppercase leading-tight text-brand-text">
          {raffle.title}
        </h2>
        {date ? <p className="text-sm font-bold uppercase text-neutral-900">{date}</p> : null}
      </div>
      <Link href={`/${raffle.code}-lista`} className={cardCtaClass}>
        VER BOLETOS
      </Link>
      {proofUpload ? (
        <Link href={`/${raffle.code}-verificador`} className={cardCtaClass}>
          SUBE TU PAGO
        </Link>
      ) : null}
    </article>
  )
}

/**
 * Home del cliente: portadas, accesos a las rifas activas, preguntas frecuentes y contacto.
 * 0 rifas activas → aviso; 1 → portadas y botones; 2 o más → una tarjeta por rifa.
 * Debajo: ganadores registrados y, si la ruleta es pública, el acceso a /ruleta.
 */
export default async function HomePage() {
  const tenant = await getTenant()
  const [config, raffles, covers, winners] = await Promise.all([
    getTenantConfig(tenant.id),
    listPublicRaffles(tenant.id),
    getCovers(tenant.id),
    listWinners(tenant.id),
  ])
  const now = new Date()
  const open = raffles.filter((r) => !isRaffleClosed(r, now))
  // Portada sin rifa abierta propia (sin rifa, con una que ya no es pública o ya cerrada) → la primera rifa
  // abierta; sin rifas abiertas, la portada no lleva botón (nunca lleva a una rifa cerrada).
  const current = pickOpenRaffle(raffles, now)
  const openById = new Map(open.map((r) => [r.id, r.code]))
  const items = covers.map((c) => {
    const code = (c.raffle_id ? openById.get(c.raffle_id) : undefined) ?? current?.code
    return { id: c.id, raffleId: c.raffle_id, image_url: c.image_url, href: code ? `/${code}-lista` : null }
  })
  const proofUpload = config.settings.proof_upload_enabled
  const channel = httpsUrlOrNull(tenant.whatsapp_channel_url)
  const hasContact = channel || tenant.facebook_id || tenant.instagram_id
  const single = open.length === 1 ? open[0] : null
  const openIds = new Set(open.map((r) => r.id))
  return (
    <main className="flex flex-1 flex-col gap-6 pb-4">
      <h1 className="px-4 text-center text-2xl font-semibold text-brand-text">{tenant.name}</h1>
      {open.length >= 2 ? (
        <>
          {/* Portadas sin rifa activa propia: arriba, con su botón a la rifa actual. */}
          <CoverCarousel covers={items.filter((c) => !c.raffleId || !openIds.has(c.raffleId))} />
          <section
            aria-label="Rifas activas"
            className="relative left-1/2 grid w-[calc(100vw-2rem)] max-w-5xl -translate-x-1/2 grid-cols-1 gap-4 md:grid-cols-2"
          >
            {open.map((r) => (
              <RaffleCard key={r.id} raffle={r} covers={items.filter((c) => c.raffleId === r.id)} proofUpload={proofUpload} />
            ))}
          </section>
        </>
      ) : (
        <>
          <CoverCarousel covers={items} />
          <div className="flex flex-col gap-3 px-4">
            {single ? (
              <>
                <Link href={`/${single.code}-lista`} className={ctaClass}>
                  VER DISPONIBLES
                </Link>
                {proofUpload ? (
                  <Link href={`/${single.code}-verificador`} className={ctaClass}>
                    SUBE TU PAGO
                  </Link>
                ) : null}
              </>
            ) : (
              <p className="text-center text-sm font-medium text-neutral-600">Pronto tendremos nuevas rifas</p>
            )}
          </div>
        </>
      )}
      <Winners winners={winners} />
      {config.settings.roulette_public && raffles.some((r) => r.is_active) ? (
        <div className="px-4">
          <Link href="/ruleta" className={ctaClass}>
            VER RULETA
          </Link>
        </div>
      ) : null}
      <Faq items={tenant.faq} />
      <section aria-labelledby="contact-title" className="flex flex-col items-center gap-3 px-4">
        <h2 id="contact-title" className="text-lg font-bold uppercase text-brand-text">
          CONTÁCTANOS
        </h2>
        {hasContact ? (
          <div className="flex flex-wrap justify-center gap-3 text-sm font-semibold">
            {channel ? (
              <a href={channel} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 rounded-xl border border-brand px-3 py-2 text-brand-text">
                <WhatsAppIcon className="h-5 w-5" /> Canal de WhatsApp
              </a>
            ) : null}
            {tenant.facebook_id ? (
              <a href={`https://facebook.com/${tenant.facebook_id}`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 rounded-xl border border-brand px-3 py-2 text-brand-text">
                <FacebookIcon className="h-5 w-5" /> Facebook
              </a>
            ) : null}
            {tenant.instagram_id ? (
              <a href={`https://instagram.com/${tenant.instagram_id}`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 rounded-xl border border-brand px-3 py-2 text-brand-text">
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
