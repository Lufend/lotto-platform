import Link from 'next/link'
import { ChevronLeft, ChevronRight, Search } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { TENANT_PAGE_SIZE, TENANT_STATUS_LABEL, tenantListQuery, type TenantStatusFilter } from '@/lib/super/tenant-form'
import type { TenantListItem } from '@/lib/super/tenants'

const nf = (n: number) => n.toLocaleString('es-MX')

/** Lista de clientes (servidor). Búsqueda, estado y página viven en la URL (formulario GET). */
export function TenantsView({
  q,
  status,
  page,
  items,
  total,
}: {
  q: string
  status: TenantStatusFilter
  page: number
  items: TenantListItem[] | null
  total: number
}) {
  const pages = Math.max(1, Math.ceil(total / TENANT_PAGE_SIZE))
  const href = (p: number) => `/super/clientes${tenantListQuery(q, status, p)}`
  return (
    <div className="space-y-4">
      <form role="search" action="/super/clientes" className="flex flex-wrap gap-2">
        <Input
          name="q"
          type="search"
          defaultValue={q}
          aria-label="Buscar cliente"
          placeholder="Nombre, identificador o dominio"
          maxLength={100}
          className="h-9 min-w-0 flex-1 bg-white sm:max-w-sm"
        />
        <select
          name="estado"
          defaultValue={status}
          aria-label="Estado"
          className="h-9 rounded-md border border-neutral-200 bg-white px-2 text-sm"
        >
          <option value="">Todos</option>
          <option value="active">Activos</option>
          <option value="suspended">Suspendidos</option>
        </select>
        <Button type="submit" variant="outline" className="h-9 bg-white">
          <Search aria-hidden /> Buscar
        </Button>
      </form>

      {items === null ? (
        <div role="alert" className="rounded-xl border border-neutral-300 bg-white p-8 text-center text-sm text-neutral-600">
          No se pudieron cargar los clientes. Intenta de nuevo en unos minutos.
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-8 text-center text-sm text-neutral-500">
          {q || status ? 'No hay clientes que coincidan con la búsqueda.' : 'Todavía no hay clientes.'}
        </div>
      ) : (
        <div className="rounded-xl border border-neutral-200 bg-white">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Cliente</TableHead>
                <TableHead>Estado</TableHead>
                <TableHead>Dominios</TableHead>
                <TableHead className="text-right">Rifas</TableHead>
                <TableHead className="text-right">Vendidos</TableHead>
                <TableHead className="text-right">Apartados</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((t) => (
                <TableRow key={t.id} data-slug={t.slug}>
                  <TableCell>
                    <Link href={`/super/clientes/${t.id}`} className="font-medium text-neutral-900 underline-offset-2 hover:underline">
                      {t.name}
                    </Link>
                    <div className="text-xs text-neutral-500">{t.slug}</div>
                  </TableCell>
                  <TableCell>
                    <Badge variant={t.status === 'active' ? 'secondary' : 'destructive'}>{TENANT_STATUS_LABEL[t.status]}</Badge>
                  </TableCell>
                  <TableCell>
                    {t.domains.length === 0 ? (
                      <span className="text-neutral-400">—</span>
                    ) : (
                      <ul className="space-y-0.5">
                        {t.domains.map((d) => (
                          <li key={d.id} className="flex flex-wrap items-center gap-1.5 text-sm">
                            <span className={d.is_primary ? 'font-medium' : ''}>{d.domain}</span>
                            {d.is_primary ? <span className="text-xs text-neutral-500">(principal)</span> : null}
                            {d.verified_at ? null : <span className="text-xs text-amber-700">sin verificar</span>}
                          </li>
                        ))}
                      </ul>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{nf(t.raffles)}</TableCell>
                  <TableCell className="text-right tabular-nums">{nf(t.tickets_paid)}</TableCell>
                  <TableCell className="text-right tabular-nums">{nf(t.tickets_reserved)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {items && total > TENANT_PAGE_SIZE ? (
        <nav aria-label="Paginación" className="flex flex-wrap items-center justify-between gap-2 text-sm text-neutral-600">
          <span>
            Página {nf(page)} de {nf(pages)} · {nf(total)} clientes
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
