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
