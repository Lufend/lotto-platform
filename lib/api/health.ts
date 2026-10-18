import 'server-only'
import pkg from '@/package.json'
import { createServiceClient } from '@/lib/supabase/service'

/** Tope de espera de la consulta a la base: un monitor no debe quedarse colgado. */
const DB_TIMEOUT_MS = 3_000

export type HealthBody = { ok: boolean; version: string; db: 'ok' | 'error' }

/** Commit desplegado (Vercel) o, fuera de Vercel, la versión de package.json. */
export function appVersion(env: Record<string, string | undefined> = process.env): string {
  return env.VERCEL_GIT_COMMIT_SHA || pkg.version
}

/**
 * Conectividad con Supabase: HEAD de a lo más una fila de `tenants` (tabla chica) con service role.
 * No devuelve filas ni conteos; cualquier error (variables faltantes, red, timeout) → false.
 */
export async function dbReachable(): Promise<boolean> {
  try {
    const { error } = await createServiceClient()
      .from('tenants')
      .select('id', { head: true })
      .limit(1)
      .abortSignal(AbortSignal.timeout(DB_TIMEOUT_MS))
    return !error
  } catch {
    return false
  }
}

/** 200 `{ ok: true, version, db: 'ok' }` o 503 con `db: 'error'`. Sin datos ni información de clientes. */
export async function handleHealth(method: 'GET' | 'HEAD' = 'GET'): Promise<Response> {
  const db = (await dbReachable()) ? 'ok' : 'error'
  if (db === 'error') console.error('[health] base de datos no disponible')
  const body: HealthBody = { ok: db === 'ok', version: appVersion(), db }
  const status = body.ok ? 200 : 503
  const headers = { 'Cache-Control': 'no-store' }
  if (method === 'HEAD') return new Response(null, { status, headers })
  return Response.json(body, { status, headers })
}
