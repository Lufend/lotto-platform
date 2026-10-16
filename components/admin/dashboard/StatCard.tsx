import Link from 'next/link'
import type { ReactNode } from 'react'

/** Tarjeta de indicador (valor grande + etiqueta); con `href` es un enlace. */
export function StatCard({
  label,
  value,
  href,
  hint,
  tone = 'default',
}: {
  label: string
  value: ReactNode
  href?: string
  hint?: string
  tone?: 'default' | 'warn'
}) {
  const body = (
    <>
      <p className="text-xs font-medium uppercase tracking-wide text-neutral-500">{label}</p>
      <p className={`mt-1 text-2xl font-semibold tabular-nums ${tone === 'warn' ? 'text-amber-700' : ''}`}>{value}</p>
      {hint ? <p className="mt-1 text-xs text-neutral-500">{hint}</p> : null}
    </>
  )
  const cls = 'block rounded-xl border border-neutral-200 bg-white p-4'
  return href ? (
    <Link href={href} className={`${cls} transition-colors hover:border-brand focus-visible:outline-2 focus-visible:outline-brand`}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  )
}
