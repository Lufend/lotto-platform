'use client'

import { useState, useTransition, type ReactNode } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { MESSAGES } from '@/lib/domain/messages'
import type { TenantSaveResult } from '@/lib/admin/actions/tenant'

const SECTIONS = [
  { href: '/admin/configuracion/marca', label: 'Marca' },
  { href: '/admin/configuracion/contenido', label: 'Contenido' },
  { href: '/admin/configuracion', label: 'Opciones' },
  { href: '/admin/configuracion/portadas', label: 'Portadas' },
  { href: '/admin/configuracion/cuentas', label: 'Cuentas' },
  { href: '/admin/configuracion/vendedores', label: 'Vendedores' },
  { href: '/admin/configuracion/usuarios', label: 'Usuarios' },
] as const

/** Pestañas (enlaces) entre las secciones de Configuración. */
export function SettingsNav() {
  const pathname = usePathname()
  return (
    <nav aria-label="Secciones de configuración" className="-mx-4 mb-6 overflow-x-auto px-4 md:mx-0 md:px-0">
      <ul className="flex gap-2 border-b border-neutral-200">
        {SECTIONS.map((s) => {
          const active = pathname === s.href
          return (
            <li key={s.href}>
              <Link
                href={s.href}
                aria-current={active ? 'page' : undefined}
                className={`relative inline-flex h-9 items-center px-3 text-sm transition-colors ${
                  active
                    ? 'font-semibold text-brand-text after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:bg-brand'
                    : 'text-neutral-600 hover:text-neutral-900'
                }`}
              >
                {s.label}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

/**
 * Envío de una sección: llama a la Server Action, muestra "Cambios guardados" o el error general y
 * guarda los errores por campo que devolvió el servidor (se limpian al editar ese campo).
 */
export function useSectionSave(action: (input: unknown) => Promise<TenantSaveResult>) {
  const [pending, start] = useTransition()
  const [formError, setFormError] = useState<string | null>(null)
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({})

  function save(input: unknown, clientErrors?: Record<string, string>) {
    setFormError(null)
    if (clientErrors && Object.keys(clientErrors).length > 0) {
      setFormError('Revisa los campos marcados.')
      return
    }
    start(async () => {
      let res: TenantSaveResult
      try {
        res = await action(input)
      } catch {
        setFormError(MESSAGES.internal)
        return
      }
      if (res.ok) {
        setServerErrors({})
        toast.success('Cambios guardados')
        return
      }
      setServerErrors(res.fieldErrors ?? {})
      setFormError(res.error)
    })
  }

  const clearServerError = (key: string) =>
    setServerErrors((e) => {
      if (!(key in e)) return e
      const next = { ...e }
      delete next[key]
      return next
    })

  return { pending, formError, serverErrors, save, clearServerError }
}

/** Barra fija inferior con el error general y el botón Guardar. */
export function SaveBar({ pending, formError }: { pending: boolean; formError: string | null }) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-20 border-t border-neutral-200 bg-white/95 backdrop-blur md:left-60">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-end gap-3 px-4 py-3 md:px-8">
        {formError ? (
          <p role="alert" className="mr-auto text-sm font-medium text-red-700">
            {formError}
          </p>
        ) : null}
        <Button type="submit" disabled={pending} className="h-9 min-w-28">
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
          {pending ? 'Guardando…' : 'Guardar'}
        </Button>
      </div>
    </div>
  )
}

/** Bloque con título de una sección del formulario. */
export function Section({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-4 rounded-xl border border-neutral-200 bg-neutral-50/50 p-4 md:p-6">
      <div className="space-y-1">
        <h2 className="text-sm font-semibold">{title}</h2>
        {description ? <p className="text-xs text-neutral-500">{description}</p> : null}
      </div>
      {children}
    </section>
  )
}
