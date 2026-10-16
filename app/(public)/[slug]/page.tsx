import { notFound, redirect } from 'next/navigation'
import { getTenant } from '@/lib/tenant'
import { getPublicRaffleByCode, getTenantConfig, isRaffleClosed } from '@/lib/public-data'
import { slugCandidates } from '@/lib/domain/slugs'
import { ticketNumberParam, verifierPrefill } from '@/lib/domain/url-params'
import { RaffleList } from '@/components/public/raffle/RaffleList'
import { Verifier } from '@/components/public/raffle/Verifier'
import { TicketView } from '@/components/public/raffle/TicketView'

/**
 * Sitio público: todo depende del cliente de la request y se lee en cada visita, así que la navegación espera al
 * servidor a propósito en lugar de transmitir un esqueleto (las páginas de rifa además responden 404/redirección
 * reales desde el render). Mismo criterio que el layout `(public)`; sin esto, `next dev` avisa "uncached data".
 */
export const instant = false

function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v
}

/**
 * Despacha `/{CODE}-{lista|verificador|boleto}`; el alias de origen solo si el cliente lo habilita.
 * El proxy ya responde 404 real a códigos o páginas inexistentes; el `notFound()` de aquí cubre la
 * ventana de su caché (p. ej. una rifa recién despublicada).
 */
export default async function RafflePage({ params, searchParams }: PageProps<'/[slug]'>) {
  const { slug } = await params
  const query = await searchParams
  const tenant = await getTenant()
  const config = await getTenantConfig(tenant.id)
  let decoded: string
  try {
    decoded = decodeURIComponent(slug)
  } catch {
    notFound() // escapes malformados (%E0%A4%A) -> 404, no 500
  }
  const candidates = slugCandidates(decoded)
  for (const c of candidates) {
    const isAlias = c !== candidates[0]
    if (isAlias && !config.settings.source_aliases_enabled) continue
    const raffle = await getPublicRaffleByCode(tenant.id, c.code)
    if (!raffle) continue
    switch (c.page) {
      case 'lista':
        if (isRaffleClosed(raffle)) redirect('/cerrado')
        return <RaffleList raffle={raffle} source={c.source} />
      case 'verificador':
        return <Verifier raffle={raffle} initialQuery={verifierPrefill(first(query.q))} />
      case 'boleto':
        return <TicketView raffle={raffle} number={ticketNumberParam(first(query.n))} />
    }
  }
  notFound()
}
