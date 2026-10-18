/**
 * Guarda para scripts que escriben o miden en la BD: solo corren contra el proyecto de STAGING.
 * Exige que el proyecto de SUPABASE_DB_URL (usuario `postgres.<ref>` del pooler o host `db.<ref>.supabase.co`)
 * sea el mismo que el de SUPABASE_URL del archivo de entorno y que sea el ref de staging conocido. Con
 * `--i-know-this-is-staging` se omite (p. ej. un staging nuevo). Nunca imprime la URL ni el ref.
 */

/** Proyecto Supabase de staging ("raca rifas"). */
export const STAGING_REF = 'zghuxizexhxvlvauyoyq'

/** Ref del proyecto en una URL de conexión de Postgres de Supabase, o null si no se reconoce. */
export function dbUrlRef(dbUrl: string): string | null {
  let u: URL
  try {
    u = new URL(dbUrl)
  } catch {
    return null
  }
  const user = decodeURIComponent(u.username)
  const fromUser = /^postgres\.([a-z0-9]{20})$/.exec(user)?.[1]
  const fromHost = /^db\.([a-z0-9]{20})\.supabase\.co$/.exec(u.hostname)?.[1]
  return fromUser ?? fromHost ?? null
}

/** Ref en SUPABASE_URL (`https://<ref>.supabase.co`), o null. */
export function apiUrlRef(apiUrl: string | undefined): string | null {
  if (!apiUrl) return null
  try {
    return /^([a-z0-9]{20})\.supabase\.co$/.exec(new URL(apiUrl).hostname)?.[1] ?? null
  } catch {
    return null
  }
}

/** Lanza si la BD no es la de staging (salvo `--i-know-this-is-staging`). */
export function assertStaging(dbUrl: string, apiUrl: string | undefined, argv: readonly string[] = process.argv): void {
  if (argv.includes('--i-know-this-is-staging')) return
  const ref = dbUrlRef(dbUrl)
  if (!ref || ref !== apiUrlRef(apiUrl) || ref !== STAGING_REF) {
    throw new Error(
      'SUPABASE_DB_URL no es el proyecto de staging (o no coincide con SUPABASE_URL): no se ejecuta. ' +
        'Si de verdad es staging, agrega --i-know-this-is-staging.',
    )
  }
}

/**
 * Guarda inversa para las herramientas de producción (`prod:preflight`, `prod:superadmin`): lanza si el destino
 * es el proyecto de STAGING, si no se reconoce ningún proyecto de Supabase o si `dbUrl` y `apiUrl` (los que se
 * den) apuntan a proyectos distintos. `allowStaging` (bandera `--allow-staging`, solo para probar las
 * herramientas) omite únicamente la comparación con staging; la coherencia entre URLs se exige siempre.
 * Nunca incluye la URL ni el ref en el mensaje.
 */
export function assertNotStaging(target: { dbUrl?: string; apiUrl?: string; allowStaging?: boolean }): void {
  const refs: (string | null)[] = []
  if (target.dbUrl !== undefined) refs.push(dbUrlRef(target.dbUrl))
  if (target.apiUrl !== undefined) refs.push(apiUrlRef(target.apiUrl))
  if (refs.length === 0 || refs.some((r) => r === null)) {
    throw new Error('No se reconoce el proyecto de Supabase del destino (URL de BD o SUPABASE_URL): no se ejecuta.')
  }
  if (new Set(refs).size > 1) {
    throw new Error('La URL de la BD y SUPABASE_URL apuntan a proyectos distintos: no se ejecuta.')
  }
  if (refs[0] === STAGING_REF && !target.allowStaging) {
    throw new Error('El destino es el proyecto de STAGING, no producción: no se ejecuta (--allow-staging solo para pruebas).')
  }
}
