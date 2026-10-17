'use client'

import { useState, useTransition } from 'react'
import { CheckCircle2, ExternalLink, Loader2, Pause, Play, Star, Trash2, UserMinus } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { StatCard } from '@/components/admin/dashboard/StatCard'
import { ConfirmDialog } from '@/components/admin/settings/list-shared'
import { MESSAGES } from '@/lib/domain/messages'
import { formatMoney } from '@/lib/domain/selection'
import { ROLE_LABEL } from '@/lib/admin/member'
import { MEMBER_STATUS_LABEL } from '@/lib/admin/config-lists'
import { CACHE_NOTE, TENANT_STATUS_LABEL, type DnsRow, type TenantDetailResult } from '@/lib/super/tenant-detail'
import type { TenantDetail, TenantDomain, TenantMember } from '@/lib/super/tenants'
import {
  addDomain,
  inviteMember,
  removeDomain,
  removeMember,
  setPrimaryDomain,
  setTenantStatus,
  verifyDomain,
} from '@/lib/super/actions/tenant-detail'

const nf = (n: number) => n.toLocaleString('es-MX')

/** Ejecuta una acción del detalle: toast de éxito/error y devuelve el resultado al llamador. */
function useDetailAction() {
  const [pending, start] = useTransition()
  function run(action: () => Promise<TenantDetailResult>, onDone?: (res: TenantDetailResult) => void) {
    start(async () => {
      let res: TenantDetailResult
      try {
        res = await action()
      } catch {
        res = { ok: false, error: MESSAGES.internal }
      }
      if (res.ok) {
        if (res.warning) toast.warning(res.warning)
        else if (res.message) toast.success(res.message)
      } else if (!res.fieldErrors) {
        toast.error(res.error)
      }
      onDone?.(res)
    })
  }
  return { pending, run }
}

/** Detalle de cliente para el superadmin: estado, métricas, dominios y miembros. */
export function TenantDetailView({ tenant, siteUrl, panelUrl }: { tenant: TenantDetail; siteUrl: string | null; panelUrl: string | null }) {
  const [confirmStatus, setConfirmStatus] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const suspended = tenant.status === 'suspended'
  const m = tenant.metrics

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">{tenant.name}</h1>
            <Badge variant={suspended ? 'destructive' : 'secondary'} data-testid="tenant-status">
              {TENANT_STATUS_LABEL[tenant.status]}
            </Badge>
          </div>
          <p className="text-sm text-neutral-600">
            Identificador <span className="font-mono">{tenant.slug}</span> · alta {new Date(tenant.created_at).toLocaleDateString('es-MX')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {siteUrl ? (
            <Button asChild variant="outline" className="bg-white">
              <a href={siteUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink aria-hidden /> Abrir sitio
              </a>
            </Button>
          ) : null}
          {panelUrl ? (
            <Button asChild variant="outline" className="bg-white">
              <a href={panelUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink aria-hidden /> Abrir panel
              </a>
            </Button>
          ) : null}
          <Button type="button" variant={suspended ? 'default' : 'destructive'} onClick={() => setConfirmStatus(true)}>
            {suspended ? <Play aria-hidden /> : <Pause aria-hidden />}
            {suspended ? 'Activar' : 'Suspender'}
          </Button>
        </div>
      </div>

      {notice ? (
        <p role="status" data-testid="status-notice" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {notice}
        </p>
      ) : null}

      <section aria-label="Métricas" className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <StatCard label="Rifas" testId="raffles" value={nf(m.raffles)} hint={`${nf(m.raffles_active)} activas`} />
        <StatCard label="Boletos vendidos" testId="paid" value={nf(m.tickets_paid)} hint="Pagados" />
        <StatCard label="Boletos apartados" testId="reserved" value={nf(m.tickets_reserved)} hint="Apartados y en revisión" />
        <StatCard label="Comprobantes pendientes" testId="pending-proofs" value={nf(m.proofs_pending)} tone={m.proofs_pending > 0 ? 'warn' : 'default'} />
        <StatCard label="$ Confirmado" testId="confirmed" value={formatMoney(m.money_confirmed)} />
      </section>

      <DomainsSection tenantId={tenant.id} domains={tenant.domains} />
      <MembersSection tenantId={tenant.id} members={tenant.members} />

      {confirmStatus ? (
        <ConfirmDialog
          title={suspended ? 'Activar cliente' : 'Suspender cliente'}
          description={
            suspended
              ? `El sitio y el panel de ${tenant.name} volverán a funcionar; ${CACHE_NOTE}.`
              : `El sitio de ${tenant.name} mostrará "Sitio en mantenimiento" y su panel no podrá hacer cambios; ${CACHE_NOTE}.`
          }
          confirmLabel={suspended ? 'Activar' : 'Suspender'}
          destructive={!suspended}
          successMessage={suspended ? 'Cliente activado' : 'Cliente suspendido'}
          onConfirm={async () => {
            const res = await setTenantStatus(tenant.id, suspended ? 'active' : 'suspended')
            if (res.ok) setNotice(res.message ?? null)
            return res
          }}
          onClose={() => setConfirmStatus(false)}
        />
      ) : null}
    </div>
  )
}

function DomainsSection({ tenantId, domains }: { tenantId: string; domains: TenantDomain[] }) {
  const [value, setValue] = useState('')
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [dns, setDns] = useState<{ domain: string; rows: DnsRow[] } | null>(null)
  /** Aviso persistente si el dominio se guardó pero Vercel falló (hasta el siguiente intento). */
  const [addWarning, setAddWarning] = useState<string | null>(null)
  const [removing, setRemoving] = useState<TenantDomain | null>(null)
  const add = useDetailAction()
  const row = useDetailAction()

  return (
    <section aria-labelledby="dominios" className="space-y-3">
      <h2 id="dominios" className="text-base font-semibold">
        Dominios
      </h2>
      <ul className="divide-y divide-neutral-100 rounded-xl border border-neutral-200 bg-white">
        {domains.map((d) => (
          <li key={d.id} data-testid={`domain-${d.domain}`} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
            <span className="font-mono text-sm break-all">{d.domain}</span>
            {d.is_primary ? <Badge variant="secondary">Principal</Badge> : null}
            {d.verified_at ? (
              <span className="inline-flex items-center gap-1 text-xs text-emerald-700">
                <CheckCircle2 className="size-3.5" aria-hidden /> Verificado
              </span>
            ) : (
              <span className="text-xs text-amber-700">Sin verificar</span>
            )}
            <div className="ml-auto flex flex-wrap gap-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={row.pending}
                aria-label={`Verificar ${d.domain}`}
                onClick={() =>
                  row.run(
                    () => verifyDomain(tenantId, d.id),
                    (res) => setDns(res.dns?.length ? { domain: d.domain, rows: res.dns } : null),
                  )
                }
              >
                Verificar
              </Button>
              {d.is_primary ? null : (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={row.pending}
                  aria-label={`Hacer principal ${d.domain}`}
                  onClick={() => row.run(() => setPrimaryDomain(tenantId, d.id))}
                >
                  <Star aria-hidden /> Hacer principal
                </Button>
              )}
              <Button type="button" variant="ghost" size="sm" aria-label={`Quitar ${d.domain}`} onClick={() => setRemoving(d)}>
                <Trash2 aria-hidden /> Quitar
              </Button>
            </div>
          </li>
        ))}
      </ul>

      {addWarning ? (
        <p role="alert" data-testid="add-domain-warning" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {addWarning}
        </p>
      ) : null}

      {dns ? (
        <div className="rounded-xl border border-neutral-200 bg-white p-4 text-sm">
          <p className="mb-2 text-neutral-700">
            Registros DNS para <span className="font-mono">{dns.domain}</span>:
          </p>
          <DnsTable rows={dns.rows} />
        </div>
      ) : null}

      <form
        noValidate
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          setFieldError(null)
          setAddWarning(null)
          add.run(
            () => addDomain(tenantId, value),
            (res) => {
              if (res.ok) {
                setAddWarning(res.warning ?? null)
                // Título con el dominio guardado (normalizado), no con lo capturado.
                setDns(res.dns?.length ? { domain: res.domain ?? value.trim(), rows: res.dns } : null)
                setValue('')
              } else if (res.fieldErrors?.domain) {
                setFieldError(res.fieldErrors.domain)
              }
            },
          )
        }}
      >
        <div className="min-w-0 flex-1 space-y-1.5 sm:max-w-sm">
          <Label htmlFor="new-domain">Nuevo dominio</Label>
          <Input
            id="new-domain"
            value={value}
            onChange={(e) => {
              setValue(e.target.value)
              setFieldError(null)
            }}
            placeholder="rifas.cliente.mx"
            maxLength={253}
            inputMode="url"
            autoCapitalize="none"
            spellCheck={false}
            className="bg-white"
            aria-invalid={fieldError ? true : undefined}
            aria-describedby={fieldError ? 'new-domain-error' : undefined}
          />
        </div>
        <Button type="submit" disabled={add.pending || !value.trim()}>
          {add.pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
          Agregar dominio
        </Button>
        {fieldError ? (
          <p id="new-domain-error" className="w-full text-sm text-red-700">
            {fieldError}
          </p>
        ) : null}
      </form>
      <p className="text-xs text-neutral-500">Al agregar, quitar o cambiar el principal, {CACHE_NOTE}.</p>

      {removing ? (
        <ConfirmDialog
          title="Quitar dominio"
          description={`${removing.domain} dejará de abrir el sitio de este cliente y se quitará del proyecto de Vercel.`}
          confirmLabel="Quitar"
          successMessage="Dominio quitado"
          onConfirm={() => removeDomain(tenantId, removing.id)}
          onClose={() => setRemoving(null)}
        />
      ) : null}
    </section>
  )
}

function MembersSection({ tenantId, members }: { tenantId: string; members: TenantMember[] }) {
  const [email, setEmail] = useState('')
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [removing, setRemoving] = useState<TenantMember | null>(null)
  const invite = useDetailAction()

  return (
    <section aria-labelledby="miembros" className="space-y-3">
      <h2 id="miembros" className="text-base font-semibold">
        Usuarios del panel
      </h2>
      {members.length === 0 ? (
        <p className="rounded-xl border border-dashed border-neutral-300 bg-white p-6 text-center text-sm text-neutral-500">
          Este cliente no tiene usuarios.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="bg-neutral-50 text-left text-xs uppercase text-neutral-500">
              <tr>
                <th className="px-4 py-2 font-medium">Correo</th>
                <th className="px-4 py-2 font-medium">Rol</th>
                <th className="px-4 py-2 font-medium">Estado</th>
                <th className="px-4 py-2" aria-label="Acciones" />
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {members.map((m) => (
                <tr key={m.id} data-testid={`member-${m.id}`}>
                  <td className="break-all px-4 py-2.5 font-medium">{m.email ?? '(sin correo)'}</td>
                  <td className="px-4 py-2.5">
                    {ROLE_LABEL[m.role]}
                    {m.role === 'seller' && m.seller_name ? <span className="text-neutral-500"> · {m.seller_name}</span> : null}
                  </td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${
                        m.status === 'invited' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {MEMBER_STATUS_LABEL[m.status]}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right">
                    <Button type="button" variant="ghost" size="sm" aria-label={`Quitar acceso a ${m.email ?? m.id}`} onClick={() => setRemoving(m)}>
                      <UserMinus aria-hidden /> Quitar acceso
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <form
        noValidate
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          setFieldError(null)
          invite.run(
            () => inviteMember(tenantId, email),
            (res) => {
              if (res.ok) setEmail('')
              else if (res.fieldErrors?.email) setFieldError(res.fieldErrors.email)
            },
          )
        }}
      >
        <div className="min-w-0 flex-1 space-y-1.5 sm:max-w-sm">
          <Label htmlFor="invite-email">Invitar administrador</Label>
          <Input
            id="invite-email"
            type="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value)
              setFieldError(null)
            }}
            placeholder="correo@cliente.mx"
            maxLength={254}
            autoComplete="off"
            inputMode="email"
            className="bg-white"
            aria-invalid={fieldError ? true : undefined}
            aria-describedby={fieldError ? 'invite-email-error' : undefined}
          />
        </div>
        <Button type="submit" disabled={invite.pending || !email.trim()}>
          {invite.pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
          Invitar
        </Button>
        {fieldError ? (
          <p id="invite-email-error" className="w-full text-sm text-red-700">
            {fieldError}
          </p>
        ) : null}
      </form>
      <p className="text-xs text-neutral-500">
        Entra como Administrador. Si el correo ya tiene cuenta, solo se le da acceso; si no, recibe una invitación. Los vendedores se
        dan de alta desde el panel del cliente.
      </p>

      {removing ? (
        <ConfirmDialog
          title="Quitar acceso"
          description={`${removing.email ?? 'Este usuario'} ya no podrá entrar al panel de este cliente. Su cuenta no se borra.`}
          confirmLabel="Quitar acceso"
          successMessage="Acceso quitado"
          onConfirm={() => removeMember(tenantId, removing.id)}
          onClose={() => setRemoving(null)}
        />
      ) : null}
    </section>
  )
}

function DnsTable({ rows }: { rows: DnsRow[] }) {
  return (
    <div className="overflow-x-auto rounded-md border border-neutral-200">
      <table className="w-full text-left text-xs">
        <thead className="bg-neutral-50 text-neutral-600">
          <tr>
            <th className="px-2 py-1.5 font-medium">Tipo</th>
            <th className="px-2 py-1.5 font-medium">Nombre</th>
            <th className="px-2 py-1.5 font-medium">Valor</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-neutral-200 font-mono">
              <td className="px-2 py-1.5">{r.type}</td>
              <td className="px-2 py-1.5 break-all">{r.name}</td>
              <td className="px-2 py-1.5 break-all">{r.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
