'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { CheckCircle2, CircleAlert, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { MESSAGES } from '@/lib/domain/messages'
import { createTenant, type CreateTenantResult } from '@/lib/super/actions/tenants'

type Fields = { slug: string; name: string; domain: string; brand_color: string; admin_email: string }
const EMPTY: Fields = { slug: '', name: '', domain: '', brand_color: '', admin_email: '' }

/** Formulario "Nuevo cliente" y, tras crearlo, la pantalla de resultado con los pasos pendientes. */
export function NewTenantForm() {
  const [fields, setFields] = useState<Fields>(EMPTY)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [result, setResult] = useState<Extract<CreateTenantResult, { ok: true }> | null>(null)
  const [pending, start] = useTransition()

  function set<K extends keyof Fields>(key: K, value: string) {
    setFields((f) => ({ ...f, [key]: value }))
    setErrors((prev) => {
      if (!(key in prev)) return prev
      const next = { ...prev }
      delete next[key]
      return next
    })
  }

  const a11y = (key: keyof Fields) =>
    errors[key] ? { 'aria-invalid': true, 'aria-describedby': `${key}-error` } : {}

  function submit(e: React.FormEvent) {
    e.preventDefault()
    setFormError(null)
    start(async () => {
      let res: CreateTenantResult
      try {
        res = await createTenant(fields)
      } catch {
        setFormError(MESSAGES.internal)
        return
      }
      if (res.ok) {
        setResult(res)
        return
      }
      setErrors(res.fieldErrors ?? {})
      setFormError(res.error)
    })
  }

  if (result) {
    return (
      <TenantCreated
        result={result}
        onAnother={() => {
          setResult(null)
          setFields(EMPTY)
        }}
      />
    )
  }

  return (
    <form onSubmit={submit} noValidate className="max-w-xl space-y-5 rounded-xl border border-neutral-200 bg-white p-5 md:p-6">
      <Field id="name" label="Nombre" error={errors.name} hint="Como aparecerá en el sitio.">
        <Input id="name" {...a11y('name')} value={fields.name} onChange={(e) => set('name', e.target.value)} maxLength={100} required />
      </Field>
      <Field id="slug" label="Identificador" error={errors.slug} hint="De 3 a 40 caracteres: minúsculas, números y guiones. No se puede cambiar.">
        <Input id="slug" {...a11y('slug')} value={fields.slug} onChange={(e) => set('slug', e.target.value)} maxLength={40} autoCapitalize="none" spellCheck={false} required />
      </Field>
      <Field id="domain" label="Dominio" error={errors.domain} hint="Por ejemplo rifas.cliente.mx (sin https://).">
        <Input
          id="domain"
          {...a11y('domain')}
          value={fields.domain}
          onChange={(e) => set('domain', e.target.value)}
          maxLength={253}
          inputMode="url"
          autoCapitalize="none"
          spellCheck={false}
          required
        />
      </Field>
      <Field id="brand_color" label="Color de marca (opcional)" error={errors.brand_color} hint="Formato #RRGGBB. El cliente puede cambiarlo después.">
        <div className="flex items-center gap-2">
          <Input
            id="brand_color"
            {...a11y('brand_color')}
            value={fields.brand_color}
            onChange={(e) => set('brand_color', e.target.value)}
            maxLength={7}
            placeholder="#CB3C35"
            spellCheck={false}
            className="max-w-40"
          />
          <input
            type="color"
            aria-label="Elegir color"
            value={/^#[0-9A-Fa-f]{6}$/.test(fields.brand_color) ? fields.brand_color : '#CB3C35'}
            onChange={(e) => set('brand_color', e.target.value.toUpperCase())}
            className="h-9 w-12 cursor-pointer rounded-md border border-neutral-200 bg-white p-1"
          />
        </div>
      </Field>
      <Field id="admin_email" label="Correo del administrador" error={errors.admin_email} hint="Recibirá la invitación para entrar al panel del cliente.">
        <Input
          id="admin_email"
          {...a11y('admin_email')}
          type="email"
          value={fields.admin_email}
          onChange={(e) => set('admin_email', e.target.value)}
          maxLength={254}
          autoComplete="off"
          inputMode="email"
          required
        />
      </Field>
      {formError ? (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {formError}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
          {pending ? 'Creando…' : 'Crear cliente'}
        </Button>
        <Button asChild variant="outline">
          <Link href="/super/clientes">Cancelar</Link>
        </Button>
      </div>
    </form>
  )
}

function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-sm text-red-700">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-neutral-500">{hint}</p>
      ) : null}
    </div>
  )
}

const VERCEL_TEXT: Record<'added' | 'exists' | 'skipped' | 'error', string> = {
  added: 'Dominio agregado al proyecto de Vercel.',
  exists: 'El dominio ya estaba en el proyecto de Vercel.',
  skipped: 'Vercel no está configurado en este entorno (sin VERCEL_API_TOKEN): agrega el dominio a mano en Vercel → Settings → Domains.',
  error: 'No se pudo agregar el dominio en Vercel.',
}

/** Resultado del alta: lo hecho y los pasos pendientes (DNS, Redirect URL de Supabase, invitación). */
function TenantCreated({ result, onAnother }: { result: Extract<CreateTenantResult, { ok: true }>; onAnother: () => void }) {
  const { tenant, vercel, www, dns, invite, acceptUrl } = result
  const vercelOk = vercel.status === 'added' || vercel.status === 'exists'
  return (
    <div className="max-w-2xl space-y-5">
      <div role="status" className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-900">
        <CheckCircle2 className="mt-0.5 size-5 shrink-0" aria-hidden />
        <div>
          <p className="font-semibold">Cliente creado: {tenant.name}</p>
          <p className="text-sm">
            Identificador <span className="font-mono">{tenant.slug}</span> · dominio <span className="font-mono">{tenant.domain}</span>
          </p>
        </div>
      </div>

      <section aria-labelledby="pendientes" className="rounded-xl border border-neutral-200 bg-white p-5">
        <h2 id="pendientes" className="mb-3 text-base font-semibold">
          Pasos pendientes
        </h2>
        <ol className="list-decimal space-y-4 pl-5 text-sm">
          <li>
            <p className="font-medium">Dominio en Vercel</p>
            <p className={vercelOk ? 'text-neutral-700' : 'text-amber-800'}>
              {VERCEL_TEXT[vercel.status]}
              {vercel.status === 'error' && vercel.message ? ` ${vercel.message}` : ''}
            </p>
            {www ? (
              <p className={www.status === 'error' ? 'text-amber-800' : 'text-neutral-700'}>
                {www.status === 'error'
                  ? `No se pudo agregar ${www.domain} en Vercel${www.message ? `: ${www.message}` : ''}. Agrégalo a mano (redirigir a ${tenant.domain}).`
                  : `También ${www.domain}, que redirige a ${tenant.domain}.`}
              </p>
            ) : null}
          </li>
          <li>
            <p className="font-medium">DNS del cliente</p>
            {dns.length > 0 ? (
              <>
                <p className="text-neutral-700">Pide al cliente crear estos registros en su DNS:</p>
                <DnsTable rows={dns} />
              </>
            ) : (
              <p className="text-neutral-700">
                Crea en el DNS del cliente el registro que indique Vercel para <span className="font-mono">{tenant.domain}</span> (Settings →
                Domains): normalmente CNAME a <span className="font-mono">cname.vercel-dns.com</span> para un subdominio, o A{' '}
                <span className="font-mono">76.76.21.21</span> para el dominio raíz.
              </p>
            )}
          </li>
          <li>
            <p className="font-medium">Redirect URL en Supabase</p>
            <p className="text-neutral-700">
              En Supabase → Authentication → URL Configuration → Redirect URLs agrega:
            </p>
            <p className="mt-1 rounded-md bg-neutral-100 px-2 py-1 font-mono text-xs break-all" data-testid="accept-url">
              {acceptUrl ?? `https://${tenant.domain}/admin/aceptar`}
            </p>
            <p className="mt-1 text-neutral-600">Sin ella, el enlace de la invitación no podrá abrir el panel del cliente.</p>
          </li>
          <li>
            <p className="font-medium">Invitación del administrador</p>
            <p className={`flex items-start gap-1.5 ${invite.ok ? 'text-neutral-700' : 'text-amber-800'}`}>
              {invite.ok ? null : <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />}
              <span data-testid="invite-result">{invite.message}</span>
            </p>
          </li>
        </ol>
      </section>

      <div className="flex flex-wrap gap-2">
        <Button asChild>
          <Link href="/super/clientes">Ver clientes</Link>
        </Button>
        <Button type="button" variant="outline" onClick={onAnother}>
          Crear otro cliente
        </Button>
      </div>
    </div>
  )
}

function DnsTable({ rows }: { rows: { type: string; name: string; value: string }[] }) {
  return (
    <div className="mt-2 overflow-x-auto rounded-md border border-neutral-200">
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
