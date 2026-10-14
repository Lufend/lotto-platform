/** Imágenes del premio en scroll horizontal con scroll-snap (solo CSS). */
export function PrizeCarousel({ images, title }: { images: string[]; title: string }) {
  if (images.length === 0) return null
  return (
    <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto [scrollbar-width:none]" aria-label="Imágenes del premio">
      {images.map((src, i) => (
        <div key={`${i}-${src}`} className="w-full shrink-0 snap-center">
          {/* eslint-disable-next-line @next/next/no-img-element -- imagen en dominio externo configurable por cliente */}
          <img
            src={src}
            alt={images.length > 1 ? `${title} — imagen ${i + 1}` : title}
            loading={i === 0 ? 'eager' : 'lazy'}
            className="aspect-square w-full rounded-xl object-cover"
          />
        </div>
      ))}
    </div>
  )
}
