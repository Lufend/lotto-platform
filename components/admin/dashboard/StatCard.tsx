import Link from 'next/link'
import type { ReactNode } from 'react'

/** Tarjeta de indicador (valor grande + etiqueta); con `href` es un enlace. */
export function StatCard({
  label,
  value,
  href,
  hint,
  tone = 'default',
  testId,
}: {
  label: string
  value: ReactNode
  href?: string
  hint?: string
  tone?: 'default' | 'warn'
  /** `data-testid` de la tarjeta (`stat-<testId>`); el valor lleva `stat-value`. */
  testId?: string
}) {
  const body = (
    <>
      <p className="text-xs font-medium uppercase tracking-wide text-neutral-500">{label}</p>
      <p data-testid="stat-value" className={`mt-1 text-2xl font-semibold tabular-nums ${tone === 'warn' ? 'text-amber-700' : ''}`}>
        {value}
      </p>
      {hint ? <p className="mt-1 text-xs text-neutral-500">{hint}</p> : null}
    </>
  )
  const cls = 'block rounded-xl border border-neutral-200 bg-white p-4'
  const tid = testId ? `stat-${testId}` : undefined
  return href ? (
    <Link href={href} data-testid={tid} className={`${cls} transition-colors hover:border-brand focus-visible:outline-2 focus-visible:outline-brand`}>
      {body}
    </Link>
  ) : (
    <div data-testid={tid} className={cls}>
      {body}
    </div>
  )
}
