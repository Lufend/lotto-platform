import 'server-only'

/**
 * Dominios del proyecto en Vercel (REST API). Solo servidor: usa `VERCEL_API_TOKEN`.
 * - Agregar: `POST /v10/projects/{VERCEL_PROJECT_ID}/domains` (+ `?teamId=` si hay `VERCEL_TEAM_ID`).
 * - Consultar / quitar: `GET` / `DELETE /v9/projects/{VERCEL_PROJECT_ID}/domains/{dominio}`.
 * Sin `VERCEL_API_TOKEN` (desarrollo, E2E) no se llama a nada y el resultado es `skipped`.
 * Nunca se registran el token ni el cuerpo completo de la respuesta.
 */

const API = 'https://api.vercel.com'
const TIMEOUT_MS = 10_000

export type VercelVerification = { type: string; domain: string; value: string }

export type VercelDomainResult = {
  status: 'added' | 'exists' | 'skipped' | 'error'
  /** Registros que pide Vercel para verificar la propiedad (solo si el dominio aún no está verificado). */
  verification?: VercelVerification[]
  /** Dominio raíz según Vercel (p. ej. `cliente.mx` para `www.cliente.mx`). */
  apexName?: string
  verified?: boolean
  /** Motivo legible (en español) cuando `status` es `error`. */
  message?: string
}

type Config = { token: string; projectId: string; teamId: string | null }

/** Configuración de la API o null si falta el token (→ `skipped`). */
function config(): Config | null | 'missing_project' {
  const token = process.env.VERCEL_API_TOKEN?.trim()
  if (!token) return null
  const projectId = process.env.VERCEL_PROJECT_ID?.trim()
  if (!projectId) return 'missing_project'
  return { token, projectId, teamId: process.env.VERCEL_TEAM_ID?.trim() || null }
}

function url(cfg: Config, path: string): string {
  const u = new URL(`${API}${path}`)
  if (cfg.teamId) u.searchParams.set('teamId', cfg.teamId)
  return u.toString()
}

async function call(cfg: Config, method: string, path: string, body?: unknown): Promise<{ status: number; json: unknown }> {
  const res = await fetch(url(cfg, path), {
    method,
    headers: { Authorization: `Bearer ${cfg.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: 'no-store',
  })
  const json = await res.json().catch(() => null)
  return { status: res.status, json }
}

/** Campos útiles de un objeto de dominio de Vercel (ignora todo lo demás). */
function parseDomain(json: unknown): Pick<VercelDomainResult, 'verification' | 'apexName' | 'verified'> {
  const o = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>
  const verification = Array.isArray(o.verification)
    ? o.verification
        .filter((v): v is Record<string, unknown> => !!v && typeof v === 'object')
        .map((v) => ({ type: String(v.type ?? ''), domain: String(v.domain ?? ''), value: String(v.value ?? '') }))
        .filter((v) => v.type && v.domain && v.value)
    : []
  return {
    verification,
    apexName: typeof o.apexName === 'string' ? o.apexName : undefined,
    verified: typeof o.verified === 'boolean' ? o.verified : undefined,
  }
}

function errorCode(json: unknown): string {
  const e = (json as { error?: { code?: unknown } } | null)?.error
  return typeof e?.code === 'string' ? e.code : 'unknown'
}

function logVercel(op: string, status: number | string, code: string) {
  console.error(`[vercel/${op}]`, { status, code })
}

const NOT_CONFIGURED = 'Falta VERCEL_PROJECT_ID en el servidor.'
const FAILED = 'Vercel no respondió como se esperaba; agrega el dominio a mano en Vercel.'
const IN_USE = 'El dominio ya está en uso en otro proyecto de Vercel.'

/**
 * Agrega el dominio al proyecto. 409 (ya existe) → `exists` con los datos actuales si es de este
 * proyecto; si pertenece a otro proyecto → `error`. Sin token → `skipped`.
 */
export async function addVercelDomain(domain: string): Promise<VercelDomainResult> {
  const cfg = config()
  if (cfg === null) return { status: 'skipped' }
  if (cfg === 'missing_project') return { status: 'error', message: NOT_CONFIGURED }
  try {
    const res = await call(cfg, 'POST', `/v10/projects/${encodeURIComponent(cfg.projectId)}/domains`, { name: domain })
    if (res.status >= 200 && res.status < 300) return { status: 'added', ...parseDomain(res.json) }
    if (res.status === 409) {
      const current = await getVercelDomain(domain)
      if (current.status === 'exists') return current
      return { status: 'error', message: IN_USE }
    }
    logVercel('add', res.status, errorCode(res.json))
    return { status: 'error', message: FAILED }
  } catch (err) {
    logVercel('add', 'fetch', err instanceof Error ? err.name : 'error')
    return { status: 'error', message: FAILED }
  }
}

/** Dominio en este proyecto: `exists` (con verificación pendiente, si hay), `error` si no está o falla. */
export async function getVercelDomain(domain: string): Promise<VercelDomainResult> {
  const cfg = config()
  if (cfg === null) return { status: 'skipped' }
  if (cfg === 'missing_project') return { status: 'error', message: NOT_CONFIGURED }
  try {
    const res = await call(cfg, 'GET', `/v9/projects/${encodeURIComponent(cfg.projectId)}/domains/${encodeURIComponent(domain)}`)
    if (res.status === 200) return { status: 'exists', ...parseDomain(res.json) }
    if (res.status !== 404) logVercel('get', res.status, errorCode(res.json))
    return { status: 'error', message: res.status === 404 ? 'El dominio no está en el proyecto de Vercel.' : FAILED }
  } catch (err) {
    logVercel('get', 'fetch', err instanceof Error ? err.name : 'error')
    return { status: 'error', message: FAILED }
  }
}

/** Quita el dominio del proyecto. 404 (ya no estaba) cuenta como éxito. */
export async function removeVercelDomain(domain: string): Promise<{ status: 'removed' | 'skipped' | 'error'; message?: string }> {
  const cfg = config()
  if (cfg === null) return { status: 'skipped' }
  if (cfg === 'missing_project') return { status: 'error', message: NOT_CONFIGURED }
  try {
    const res = await call(cfg, 'DELETE', `/v9/projects/${encodeURIComponent(cfg.projectId)}/domains/${encodeURIComponent(domain)}`)
    if ((res.status >= 200 && res.status < 300) || res.status === 404) return { status: 'removed' }
    logVercel('remove', res.status, errorCode(res.json))
    return { status: 'error', message: FAILED }
  } catch (err) {
    logVercel('remove', 'fetch', err instanceof Error ? err.name : 'error')
    return { status: 'error', message: FAILED }
  }
}
