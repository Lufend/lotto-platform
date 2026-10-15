'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ChevronLeft, ChevronRight, MessageCircle, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { PROOF_PAGE_SIZE, PROOF_STATUSES, PROOF_TAB_LABEL, proofQuery, type ProofStatus, type ProofView } from '@/lib/admin/proof-list'
import { ProofCard } from './ProofCard'

const nf = (n: number) => n.toLocaleString('es-MX')

export type Approved = { fullName: string; paid: number; whatsappUrl: string | null }

const EMPTY: Record<ProofStatus, string> = {
  pending: 'No hay comprobantes pendientes.',
  approved: 'Todavía no hay comprobantes aprobados.',
  rejected: 'No hay comprobantes rechazados.',
}

/**
 * Cola de comprobantes (cliente). Pestaña y página viven en la URL; la lista se pinta en el servidor.
 * Tras aprobar se muestra el enlace "WHATSAPP: PAGO CONFIRMADO" (la tarjeta sale de Pendientes).
 */
export function ProofsView({
  status,
  page,
  items,
  total,
  timeZone,
  phoneFormat,
}: {
  status: ProofStatus
  page: number
  items: ProofView[] | null
  total: number
  timeZone: string
  phoneFormat: 'north' | 'center'
}) {
  const [approved, setApproved] = useState<Approved | null>(null)
  const pages = Math.max(1, Math.ceil(total / PROOF_PAGE_SIZE))
  const href = (s: ProofStatus, p = 1) => `/admin/comprobantes${proofQuery(s, p)}`

  return (
    <div className="space-y-4">
      <nav aria-label="Estado de los comprobantes" className="flex gap-1 rounded-xl border border-neutral-200 bg-white p-1 sm:w-fit">
        {PROOF_STATUSES.map((s) => (
          <Link
            key={s}
            href={href(s)}
            aria-current={s === status ? 'page' : undefined}
            className={`flex-1 rounded-lg px-4 py-1.5 text-center text-sm sm:flex-none ${
              s === status ? 'bg-brand-soft font-semibold text-brand' : 'text-neutral-600 hover:bg-neutral-100'
            }`}
          >
            {PROOF_TAB_LABEL[s]}
          </Link>
        ))}
      </nav>

      {approved ? (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
          <p className="mr-auto">
            Pago aprobado{approved.fullName ? ` de ${approved.fullName}` : ''}:{' '}
            {approved.paid === 1 ? '1 boleto pagado.' : `${nf(approved.paid)} boletos pagados.`}
          </p>
          {approved.whatsappUrl ? (
            <Button asChild className="h-9 bg-emerald-600 font-semibold text-white hover:bg-emerald-700">
              <a href={approved.whatsappUrl} target="_blank" rel="noopener noreferrer">
                <MessageCircle aria-hidden /> WHATSAPP: PAGO CONFIRMADO
              </a>
            </Button>
          ) : null}
          <Button variant="ghost" size="icon" className="size-8" aria-label="Cerrar aviso" onClick={() => setApproved(null)}>
            <X aria-hidden />
          </Button>
        </div>
      ) : null}

      {items === null ? (
        <div role="alert" className="rounded-xl border border-neutral-300 bg-white p-8 text-center text-sm text-neutral-600">
          No se pudieron cargar los comprobantes. Intenta de nuevo en unos minutos.
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-8 text-center text-sm text-neutral-500">{EMPTY[status]}</div>
      ) : (
        <ul className="grid gap-3" aria-label={PROOF_TAB_LABEL[status]}>
          {items.map((p) => (
            <li key={p.id}>
              <ProofCard proof={p} timeZone={timeZone} phoneFormat={phoneFormat} onApproved={setApproved} />
            </li>
          ))}
        </ul>
      )}

      {items && total > PROOF_PAGE_SIZE ? (
        <nav aria-label="Paginación" className="flex flex-wrap items-center justify-between gap-2 text-sm text-neutral-600">
          <span>
            Página {nf(page)} de {nf(pages)} · {nf(total)} comprobantes
          </span>
          <div className="flex gap-2">
            <PageLink href={page > 1 ? href(status, page - 1) : null}>
              <ChevronLeft aria-hidden /> Anterior
            </PageLink>
            <PageLink href={page < pages ? href(status, page + 1) : null}>
              Siguiente <ChevronRight aria-hidden />
            </PageLink>
          </div>
        </nav>
      ) : null}
    </div>
  )
}

function PageLink({ href, children }: { href: string | null; children: React.ReactNode }) {
  if (!href) {
    return (
      <Button variant="outline" className="h-9 bg-white" disabled>
        {children}
      </Button>
    )
  }
  return (
    <Button asChild variant="outline" className="h-9 bg-white">
      <Link href={href}>{children}</Link>
    </Button>
  )
}
