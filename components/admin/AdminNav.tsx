'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { House, Ticket, Hash, Receipt, Users, Trophy, Settings, Menu, type LucideIcon } from 'lucide-react'
import { isNavActive, navItemsFor, type Role } from '@/lib/admin/member'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

const ICONS: Record<string, LucideIcon> = {
  '/admin': House,
  '/admin/rifas': Ticket,
  '/admin/boletos': Hash,
  '/admin/comprobantes': Receipt,
  '/admin/participantes': Users,
  '/admin/ruleta': Trophy,
  '/admin/configuracion': Settings,
}

/**
 * Navegación del panel según el rol (Rifas y Configuración ocultas para el vendedor).
 * `sidebar`: barra lateral de escritorio. `mobile`: botón "Menú" con lista desplegable.
 * Ocultar enlaces es solo UI: cada página exige su rol con `requireMember`.
 */
export function AdminNav({ role, variant }: { role: Role; variant: 'sidebar' | 'mobile' }) {
  const pathname = usePathname()
  const items = navItemsFor(role)

  if (variant === 'mobile') {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon-lg" aria-label="Menú">
            <Menu />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56">
          {items.map((item) => {
            const Icon = ICONS[item.href]
            const active = isNavActive(item.href, pathname)
            return (
              <DropdownMenuItem key={item.href} asChild className={active ? 'bg-brand-soft font-semibold text-brand-text' : ''}>
                <Link href={item.href} aria-current={active ? 'page' : undefined}>
                  {Icon ? <Icon /> : null}
                  {item.label}
                </Link>
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }

  return (
    <nav aria-label="Panel" className="flex flex-col gap-1 p-3">
      {items.map((item) => {
        const Icon = ICONS[item.href]
        const active = isNavActive(item.href, pathname)
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? 'page' : undefined}
            className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors ${
              active ? 'bg-brand-soft font-semibold text-brand-text' : 'text-neutral-700 hover:bg-neutral-100 hover:text-neutral-900'
            }`}
          >
            {Icon ? <Icon className="size-4 shrink-0" aria-hidden /> : null}
            {item.label}
          </Link>
        )
      })}
    </nav>
  )
}
