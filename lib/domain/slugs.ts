export type RafflePage = 'lista' | 'verificador' | 'boleto'
export type SlugCandidate = {
  code: string
  page: RafflePage
  source: 't' | 'f' | 'n' | 'v' | null
}

/** Páginas de rifa `/{CODE}-{página}` (`app/(public)/[slug]/page.tsx`); el proxy responde 404 a cualquier otra. */
export const RAFFLE_PAGES: readonly string[] = ['lista', 'verificador', 'boleto']
const SOURCES: readonly string[] = ['s', 't', 'f', 'n', 'v']

export function slugCandidates(segment: string): SlugCandidate[] {
  const i = segment.lastIndexOf('-')
  if (i <= 0) return []
  const code = segment.slice(0, i)
  const page = segment.slice(i + 1).toLowerCase()
  if (!RAFFLE_PAGES.includes(page)) return []
  const out: SlugCandidate[] = [{ code, page: page as RafflePage, source: null }]
  if (page === 'lista' && code.length >= 3) {
    const letter = code[1].toLowerCase()
    if (SOURCES.includes(letter)) {
      out.push({
        code: code[0] + code.slice(2),
        page: 'lista',
        source: letter === 's' ? null : (letter as 't' | 'f' | 'n' | 'v'),
      })
    }
  }
  return out
}
