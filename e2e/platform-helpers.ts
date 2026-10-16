import { createClient } from '@supabase/supabase-js'
import type { Browser } from '@playwright/test'
import { config } from 'dotenv'
import postgres from 'postgres'

config({ path: '.env.test', quiet: true })

/*
 * Utilidades de las pruebas de plataforma que crean un cliente propio (`e2e-<rand>`): conexión a la BD
 * por uso, cliente de servicio de Supabase (Auth admin y Storage) y la limpieza total de ese cliente.
 * Todo se filtra por el id del cliente de prueba: nunca toca `demo` ni otros clientes.
 */

/** Conexión por uso (con `fullyParallel` las pruebas de un archivo pueden correr en workers distintos). */
export async function withSql<T>(fn: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} })
  try {
    return await fn(sql)
  } finally {
    await sql.end()
  }
}

/** Cliente de Supabase con service role (solo en las pruebas; nunca se imprime la llave). */
export function serviceClient() {
  return createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

/** Rutas de todos los objetos bajo `prefix` (recursivo; las carpetas vienen con `id` null). */
async function listObjects(bucket: string, prefix: string): Promise<string[]> {
  const storage = serviceClient().storage.from(bucket)
  const out: string[] = []
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await storage.list(prefix, { limit: 1000, offset })
    if (error) throw new Error(`No se pudo listar ${bucket}/${prefix}: ${error.message}`)
    for (const o of data ?? []) {
      const p = `${prefix}/${o.name}`
      if (o.id) out.push(p)
      else out.push(...(await listObjects(bucket, p)))
    }
    if ((data ?? []).length < 1000) return out
  }
}

/** Borra los objetos de Storage del cliente (`proofs` y `public-assets`, prefijo `<tenantId>/`). */
export async function removeTenantStorage(tenantId: string): Promise<number> {
  let removed = 0
  for (const bucket of ['proofs', 'public-assets']) {
    const paths = await listObjects(bucket, tenantId)
    for (let i = 0; i < paths.length; i += 100) {
      const { error } = await serviceClient().storage.from(bucket).remove(paths.slice(i, i + 100))
      if (error) throw new Error(`No se pudieron borrar objetos de ${bucket}: ${error.message}`)
    }
    removed += paths.length
  }
  return removed
}

/**
 * Limpieza total de un cliente de prueba: exige slug `e2e-…` (nunca `demo` ni clientes reales), borra sus
 * objetos de Storage, sus contadores de `rate_limits` (las llaves llevan el id) y el cliente por id
 * (cascada: dominios, miembros, rifas, boletos, contactos, comprobantes, giros, auditoría).
 */
export async function deleteTestTenant(tenantId: string): Promise<void> {
  const [t] = await withSql((sql) => sql<{ slug: string }[]>`select slug from tenants where id = ${tenantId}`)
  if (!t) return
  if (!t.slug.startsWith('e2e-')) throw new Error(`No es un cliente de prueba: ${t.slug}`)
  await removeTenantStorage(tenantId)
  await withSql(async (sql) => {
    await sql`delete from rate_limits where position(${tenantId} in key) > 0`
    await sql`delete from tenants where id = ${tenantId}`
  })
}

/**
 * Ejecuta cada paso de limpieza por separado: un fallo no salta los demás. Los errores de limpieza se
 * registran sin datos personales (solo el paso y el tipo/código del error). Si la prueba ya había
 * fallado (`original`), se relanza ese error para no ocultarlo; si no, se lanza uno que nombra los pasos
 * fallidos (una fuga de datos de prueba no debe pasar en silencio).
 */
export async function runCleanup(
  label: string,
  steps: [string, () => Promise<unknown>][],
  original: { error: unknown } | null,
): Promise<void> {
  const failed: string[] = []
  for (const [step, fn] of steps) {
    try {
      await fn()
    } catch (e) {
      failed.push(step)
      const err = e as { name?: string; code?: string }
      console.warn(`[${label}] limpieza falló en "${step}": ${err?.code ?? err?.name ?? 'Error'}`)
    }
  }
  if (original) throw original.error
  if (failed.length) throw new Error(`[${label}] limpieza incompleta: ${failed.join(', ')}`)
}

/** JPEG pequeño generado en el navegador (comprobante de prueba). */
export async function makeTestJpeg(browser: Browser): Promise<Buffer> {
  const page = await browser.newPage()
  try {
    const b64 = await page.evaluate(async () => {
      const c = document.createElement('canvas')
      c.width = 320
      c.height = 480
      const ctx = c.getContext('2d')!
      ctx.fillStyle = '#f5f5f5'
      ctx.fillRect(0, 0, c.width, c.height)
      ctx.fillStyle = '#1d4ed8'
      ctx.fillRect(0, 0, c.width, 70)
      const blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/jpeg', 0.9))
      const bytes = new Uint8Array(await blob.arrayBuffer())
      let s = ''
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      return btoa(s)
    })
    return Buffer.from(b64, 'base64')
  } finally {
    await page.close()
  }
}
