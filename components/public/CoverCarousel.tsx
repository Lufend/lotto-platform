import Link from 'next/link'

export type CoverItem = { id: string; image_url: string; href: string | null }

/** Botón "-VER BOLETOS-" sobre la portada: píldora blanca con borde y texto de marca, centrada abajo. */
const pillClass =
  'absolute bottom-4 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border-2 border-brand bg-white px-6 py-2 text-sm font-extrabold uppercase tracking-wide text-brand-text shadow-lg'

/** Portadas en scroll horizontal con scroll-snap (solo CSS); cada una con su botón a la lista. */
export function CoverCarousel({ covers, className = 'px-4' }: { covers: CoverItem[]; className?: string }) {
  if (covers.length === 0) return null
  return (
    <div className={`flex snap-x snap-mandatory gap-3 overflow-x-auto [scrollbar-width:none] ${className}`} aria-label="Portadas">
      {covers.map((c, i) => {
        // eslint-disable-next-line @next/next/no-img-element -- portada en dominio externo configurable por cliente
        const img = <img src={c.image_url} alt={`Portada ${i + 1}`} className="aspect-square w-full rounded-xl object-cover" />
        return (
          <div key={c.id} className="relative w-full shrink-0 snap-center">
            {c.href ? (
              // La imagen también lleva a la lista; para lectores de pantalla y teclado basta el botón.
              <Link href={c.href} tabIndex={-1} aria-hidden>
                {img}
              </Link>
            ) : (
              img
            )}
            {c.href ? (
              <Link href={c.href} className={pillClass}>
                -VER BOLETOS-
              </Link>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
