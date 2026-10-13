export function normalizePhone(input: string): string | null {
  const d = input.replace(/\D/g, '')
  if (d.length === 10) return d
  if (d.length === 12 && d.startsWith('52')) return d.slice(2)
  if (d.length === 13 && d.startsWith('521')) return d.slice(3)
  return null
}

export function formatPhone(phone10: string, style: 'north' | 'center'): string {
  const p = phone10
  if (style === 'north') return `(${p.slice(0, 3)}) ${p.slice(3, 6)} ${p.slice(6)}`
  return `(${p.slice(0, 2)}) ${p.slice(2, 4)} ${p.slice(4, 6)} ${p.slice(6, 8)} ${p.slice(8)}`
}

export function whatsappCode(countryCode: string | null | undefined): string {
  const c = (countryCode ?? '').replace(/\D/g, '')
  if (c === '' || c === '52') return '521'
  return c
}

export function waLink(phone10: string, countryCode: string, text?: string): string {
  const base = `https://api.whatsapp.com/send?phone=${whatsappCode(countryCode)}${phone10}`
  return text ? `${base}&text=${encodeURIComponent(text)}` : base
}
