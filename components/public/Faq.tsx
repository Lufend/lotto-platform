/** Preguntas frecuentes como acordeón nativo `<details>`. */
export function Faq({ items }: { items: { q: string; a: string }[] }) {
  if (items.length === 0) return null
  return (
    <section aria-labelledby="faq-title" className="px-4">
      <h2 id="faq-title" className="mb-3 text-center text-lg font-bold uppercase text-brand-text">
        PREGUNTAS FRECUENTES
      </h2>
      <div className="flex flex-col gap-2">
        {items.map((f, i) => (
          <details key={i} className="rounded-xl border border-brand bg-white px-4 py-3 text-neutral-900">
            <summary className="cursor-pointer text-sm font-semibold">{f.q}</summary>
            <p className="mt-2 whitespace-pre-line text-sm text-neutral-700">{f.a}</p>
          </details>
        ))}
      </div>
    </section>
  )
}
