import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getTenant } from '@/lib/tenant'
import { getRouletteDraws, getTenantConfig, listPublicRaffles, pickCurrentRaffle } from '@/lib/public-data'
import { PublicRoulette } from '@/components/public/RouletteWheel'

/**
 * Sitio público: todo depende del cliente de la request y se lee en cada visita, así que la navegación espera al
 * servidor a propósito en lugar de transmitir un esqueleto (las páginas de rifa además responden 404/redirección
 * reales desde el render). Mismo criterio que el layout `(public)`; sin esto, `next dev` avisa "uncached data".
 */
export const instant = false

/**
 * Ruleta pública (`settings.roulette_public`; si no, 404): selector de rifas activas (`?rifa=CODE`),
 * la rueda y los últimos giros. Solo muestra: los giros se hacen en el panel.
 */
export default async function RuletaPage({ searchParams }: PageProps<'/ruleta'>) {
  const tenant = await getTenant()
  const [config, raffles] = await Promise.all([getTenantConfig(tenant.id), listPublicRaffles(tenant.id)])
  if (!config.settings.roulette_public) notFound()
  const { rifa } = await searchParams
  const wanted = (Array.isArray(rifa) ? rifa[0] : rifa)?.toLowerCase()
  const active = raffles.filter((r) => r.is_active)
  const selected = active.find((r) => r.code.toLowerCase() === wanted) ?? pickCurrentRaffle(active)
  const draws = selected ? await getRouletteDraws(selected.id) : []
  return (
    <main className="flex flex-1 flex-col gap-5 px-4 pb-6">
      <h1 className="text-center text-2xl font-bold uppercase text-brand-text">RULETA</h1>
      {active.length > 1 ? (
        <nav aria-label="Rifas" className="flex flex-wrap justify-center gap-2">
          {active.map((r) => {
            const current = r.id === selected?.id
            return (
              <Link
                key={r.id}
                href={`/ruleta?rifa=${encodeURIComponent(r.code)}`}
                aria-current={current ? 'page' : undefined}
                className={`rounded-full border-2 border-brand px-3 py-1.5 text-xs font-bold uppercase ${
                  current ? 'bg-brand text-brand-contrast' : 'bg-white text-brand-text'
                }`}
              >
                {r.title}
              </Link>
            )
          })}
        </nav>
      ) : null}
      {selected ? (
        <>
          <p className="text-center text-base font-bold uppercase text-neutral-900">{selected.title}</p>
          <PublicRoulette key={selected.id} raffleId={selected.id} digits={selected.digits} initialDraws={draws} />
        </>
      ) : (
        <p className="text-center text-sm font-medium text-neutral-600">Pronto tendremos nuevas rifas</p>
      )}
    </main>
  )
}
