import Link from 'next/link'
import { ChevronLeft, ChevronRight, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { CONTACT_PAGE_SIZE, contactQuery, type ContactRow } from '@/lib/admin/contact-list'
import { formatPhone } from '@/lib/domain/phone'
import { BlockedBadge } from './BlockedBadge'

const nf = (n: number) => n.toLocaleString('es-MX')

/** Lista de participantes (servidor). Búsqueda y página viven en la URL (GET). */
export function ContactsView({
  q,
  page,
  items,
  total,
  phoneFormat,
}: {
  q: string
  page: number
  items: ContactRow[] | null
  total: number
  phoneFormat: 'north' | 'center'
}) {
  const pages = Math.max(1, Math.ceil(total / CONTACT_PAGE_SIZE))
  const href = (p: number) => `/admin/participantes${contactQuery(q, p)}`
  return (
    <div className="space-y-4">
      <form role="search" action="/admin/participantes" className="flex gap-2 sm:max-w-md">
        <Input
          name="q"
          type="search"
          defaultValue={q}
          aria-label="Buscar participante"
          placeholder="Teléfono o nombre"
          maxLength={60}
          className="h-9 bg-white"
        />
        <Button type="submit" variant="outline" className="h-9 bg-white">
          <Search aria-hidden /> Buscar
        </Button>
      </form>

      {items === null ? (
        <div role="alert" className="rounded-xl border border-neutral-300 bg-white p-8 text-center text-sm text-neutral-600">
          No se pudieron cargar los participantes. Intenta de nuevo en unos minutos.
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-8 text-center text-sm text-neutral-500">
          {q ? 'No hay participantes que coincidan con la búsqueda.' : 'Todavía no hay participantes.'}
        </div>
      ) : (
        <div className="rounded-xl border border-neutral-200 bg-white">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Teléfono</TableHead>
                <TableHead>Nombre</TableHead>
                <TableHead>Estado</TableHead>
                <TableHead>Bloqueado</TableHead>
                <TableHead className="text-right">Boletos</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>
                    <Link href={`/admin/participantes/${c.phone}`} className="font-medium text-brand-text underline-offset-2 hover:underline">
                      {formatPhone(c.phone, phoneFormat)}
                    </Link>
                  </TableCell>
                  <TableCell>{[c.name, c.lastName].filter(Boolean).join(' ') || '—'}</TableCell>
                  <TableCell>{c.state ?? '—'}</TableCell>
                  <TableCell>{c.blocked ? <BlockedBadge /> : <span className="text-neutral-400">—</span>}</TableCell>
                  <TableCell className="text-right tabular-nums">{nf(c.tickets)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {items && total > CONTACT_PAGE_SIZE ? (
        <nav aria-label="Paginación" className="flex flex-wrap items-center justify-between gap-2 text-sm text-neutral-600">
          <span>
            Página {nf(page)} de {nf(pages)} · {nf(total)} participantes
          </span>
          <div className="flex gap-2">
            <PageLink href={page > 1 ? href(page - 1) : null}>
              <ChevronLeft aria-hidden /> Anterior
            </PageLink>
            <PageLink href={page < pages ? href(page + 1) : null}>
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
