/** Alta y lista de clientes de la plataforma: validación y parámetros (puro: servidor y cliente). */
import { z } from 'zod'
import { normalizeDomainInput } from '@/lib/tenant'
import { TENANT_STATUS_LABEL } from '@/lib/super/tenant-detail'
import { inviteRedirectUrl } from '@/lib/admin/config-lists'

export { TENANT_STATUS_LABEL }

/** Dominio capturado → forma guardada (`normalizeDomainInput`, idéntica a `normalize_domain` en SQL). */
export const domainInputSchema = z
  .string()
  .max(300, 'Dominio no válido.')
  .transform((v, ctx) => {
    const d = normalizeDomainInput(v)
    if (!d) {
      ctx.addIssue({ code: 'custom', message: 'Dominio no válido (p. ej. rifas.cliente.mx).' })
      return z.NEVER
    }
    return d
  })

export const SLUG_RE = /^[a-z0-9-]{3,40}$/

/**
 * Formulario "Nuevo cliente". Mismas reglas que `super_create_tenant` (0024): slug `^[a-z0-9-]{3,40}$`
 * (se pasa a minúsculas), nombre 1..100, dominio normalizado con `normalizeDomainInput` (idéntico a
 * `normalize_domain`), color `#RRGGBB` opcional, correo del primer administrador.
 */
export const createTenantSchema = z.object({
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(SLUG_RE, 'De 3 a 40 caracteres: minúsculas, números y guiones.'),
  name: z.string().trim().min(1, 'Escribe el nombre.').max(100, 'Máximo 100 caracteres.'),
  domain: domainInputSchema,
  brand_color: z
    .string()
    .trim()
    .regex(/^(#[0-9A-Fa-f]{6})?$/, 'Color en formato #RRGGBB.')
    .transform((v) => (v ? v.toUpperCase() : '')),
  admin_email: z.string().trim().toLowerCase().max(254, 'Correo no válido.').pipe(z.email('Correo no válido.')),
})

export type CreateTenantInput = z.infer<typeof createTenantSchema>

/** `localhost` o `*.localhost` (dominios de desarrollo). */
function isLocalDomain(domain: string): boolean {
  return domain === 'localhost' || domain.endsWith('.localhost')
}

/**
 * URL de aceptación de invitaciones del cliente: `https://<dominio>/admin/aceptar`. En desarrollo
 * (`*.localhost`) usa `http` y el puerto del host de la request (`panel.localhost:3000` → `:3000`).
 */
export function tenantAcceptUrl(domain: string, requestHost: string): string | null {
  const port = isLocalDomain(domain) ? (/:([0-9]{1,5})$/.exec(requestHost.trim())?.[1] ?? null) : null
  return inviteRedirectUrl(port ? `${domain}:${port}` : domain)
}

/**
 * Registro DNS habitual de Vercel para apuntar el dominio, a partir del `apexName` que devuelve Vercel
 * (raíz → A 76.76.21.21; subdominio → CNAME cname.vercel-dns.com). Sin `apexName` válido → null
 * (no se adivina la raíz: `com.mx` y similares).
 */
export function suggestedDnsRecord(domain: string, apexName?: string): { type: 'A' | 'CNAME'; name: string; value: string } | null {
  if (!apexName) return null
  if (domain === apexName) return { type: 'A', name: '@', value: '76.76.21.21' }
  if (!domain.endsWith('.' + apexName)) return null
  return { type: 'CNAME', name: domain.slice(0, -(apexName.length + 1)), value: 'cname.vercel-dns.com' }
}

// Lista de clientes ---------------------------------------------------------------------------------

export const TENANT_PAGE_SIZE = 25
export type TenantStatusFilter = '' | 'active' | 'suspended'

type RawParams = Record<string, string | string[] | undefined>

function one(sp: RawParams, key: string): string {
  const v = sp[key]
  const s = Array.isArray(v) ? v[0] : v
  return typeof s === 'string' ? s : ''
}

/** `?q=&estado=&page=` (q ≤ 100; estado inválido → todos; página inválida → 1). */
export function parseTenantListParams(sp: RawParams): { q: string; status: TenantStatusFilter; page: number } {
  const q = one(sp, 'q').trim().slice(0, 100)
  const e = one(sp, 'estado')
  const status: TenantStatusFilter = e === 'active' || e === 'suspended' ? e : ''
  const pageRaw = Number(one(sp, 'page'))
  return { q, status, page: Number.isInteger(pageRaw) && pageRaw >= 1 && pageRaw <= 100_000 ? pageRaw : 1 }
}

export function tenantListQuery(q: string, status: TenantStatusFilter, page = 1): string {
  const p = new URLSearchParams()
  if (q) p.set('q', q)
  if (status) p.set('estado', status)
  if (page > 1) p.set('page', String(page))
  const s = p.toString()
  return s ? `?${s}` : ''
}

