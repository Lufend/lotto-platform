'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

const ITEMS = [
  { href: '/super', label: 'Inicio' },
  { href: '/super/clientes', label: 'Clientes' },
] as const

function isActive(href: string, pathname: string): boolean {
  return href === '/super' ? pathname === href : pathname === href || pathname.startsWith(href + '/')
}

/** Navegación del área de superadmin (pestañas en el encabezado). */
export function SuperNav() {
  const pathname = usePathname()
  return (
    <nav aria-label="Plataforma" className="flex gap-1">
      {ITEMS.map((item) => {
        const active = isActive(item.href, pathname)
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? 'page' : undefined}
            className={`rounded-lg px-3 py-1.5 text-sm transition-colors ${
              active ? 'bg-brand-soft font-semibold text-brand-text' : 'text-neutral-700 hover:bg-neutral-100 hover:text-neutral-900'
            }`}
          >
            {item.label}
          </Link>
        )
      })}
    </nav>
  )
}
