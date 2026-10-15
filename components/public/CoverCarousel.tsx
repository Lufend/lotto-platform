import Link from 'next/link'

export type CoverItem = { id: string; image_url: string; href: string | null }

/** Portadas en scroll horizontal con scroll-snap (solo CSS). */
export function CoverCarousel({ covers }: { covers: CoverItem[] }) {
  if (covers.length === 0) return null
  return (
    <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 [scrollbar-width:none]" aria-label="Portadas">
      {covers.map((c, i) => {
        // eslint-disable-next-line @next/next/no-img-element -- portada en dominio externo configurable por cliente
        const img = <img src={c.image_url} alt={`Portada ${i + 1}`} className="aspect-square w-full rounded-xl object-cover" />
        return (
          <div key={c.id} className="w-full shrink-0 snap-center">
            {c.href ? <Link href={c.href}>{img}</Link> : img}
          </div>
        )
      })}
    </div>
  )
}
