import { sanitizePrizeHtml } from '@/lib/prize-html'

/** HTML del premio (saneado en el servidor). */
export function PrizeHtml({ html }: { html: string | null }) {
  const clean = html ? sanitizePrizeHtml(html) : ''
  if (!clean) return null
  return (
    <div
      className="flex flex-col gap-2 text-center text-base text-neutral-900 [&_h2]:text-xl [&_h2]:font-bold [&_h2]:uppercase [&_h3]:text-lg [&_h3]:font-bold [&_ol]:list-inside [&_ol]:list-decimal [&_ul]:list-inside [&_ul]:list-disc"
      dangerouslySetInnerHTML={{ __html: clean }}
    />
  )
}
