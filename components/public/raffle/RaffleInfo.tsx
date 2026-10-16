import type { PublicRaffle } from '@/lib/public-data'
import type { PricePackage } from '@/lib/domain/pricing'
import { WhatsAppIcon } from '../Icons'
import { PrizeCarousel } from './PrizeCarousel'
import { PriceTable } from './PriceTable'
import { PrizeHtml } from './PrizeHtml'
import { httpsUrlOrNull } from '@/lib/domain/url-params'
import { WinnerBanner } from '../Winners'

const TZ = 'America/Mexico_City'

/** "16 DE OCTUBRE 2026" (es-MX, hora del centro). `null` si no hay fecha válida. */
export function drawDateLabel(iso: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  const parts = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'long', year: 'numeric', timeZone: TZ }).formatToParts(d)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return `${get('day')} DE ${get('month')} ${get('year')}`.toUpperCase()
}

/** Texto de fecha de la rifa: "AL AGOTARSE LOS BOLETOS" o la fecha del sorteo (null si no hay). */
export function raffleDateText(raffle: Pick<PublicRaffle, 'date_mode' | 'draw_date'>): string | null {
  return raffle.date_mode === 'SOLD_OUT' ? 'AL AGOTARSE LOS BOLETOS' : drawDateLabel(raffle.draw_date)
}

/** Cabecera de la lista: banner del ganador (si hay), título, fecha, premio, precios, descripción, canal y llamado a elegir. */
export function RaffleInfo({
  raffle,
  packages,
  whatsappChannelUrl,
}: {
  raffle: PublicRaffle
  packages: PricePackage[]
  whatsappChannelUrl: string | null
}) {
  const date = raffleDateText(raffle)
  const channel = httpsUrlOrNull(whatsappChannelUrl)
  return (
    <section className="flex flex-col gap-4">
      {raffle.winner_ticket ? <WinnerBanner ticket={raffle.winner_ticket} name={raffle.winner_name} /> : null}
      <div className="flex flex-col gap-1 text-center">
        <h1 className="text-3xl font-extrabold uppercase leading-tight text-brand-text">{raffle.title}</h1>
        {date ? <p className="text-base font-bold uppercase text-neutral-900">{date}</p> : null}
      </div>
      <PrizeCarousel images={raffle.prize_images ?? []} title={raffle.title} />
      <PriceTable packages={packages} isFree={raffle.is_free} />
      <PrizeHtml html={raffle.prize_html} />
      {channel ? (
        <a
          href={channel}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-center gap-2 rounded-xl border-2 border-[#25D366] bg-[#25D366] px-4 py-3 text-sm font-bold uppercase text-white"
        >
          <WhatsAppIcon className="h-5 w-5" />
          ÚNETE A NUESTRO CANAL DE WHATSAPP
        </a>
      ) : null}
      <p className="rounded-xl border-2 border-brand bg-neutral-50 px-4 py-3 text-center text-base font-bold uppercase text-brand-text">
        HAZ CLICK ABAJO EN TU NÚMERO DE LA SUERTE
      </p>
    </section>
  )
}
