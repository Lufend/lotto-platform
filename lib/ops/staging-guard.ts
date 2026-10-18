/**
 * Guarda para scripts que escriben o miden en la BD: solo corren contra el proyecto de STAGING.
 * Exige que el proyecto de SUPABASE_DB_URL (usuario `postgres.<ref>` del pooler o host `db.<ref>.supabase.co`)
 * sea el mismo que el de SUPABASE_URL del archivo de entorno y que sea el ref de staging conocido. Con
 * `--i-know-this-is-staging` se omite (p. ej. un staging nuevo). Nunca imprime la URL ni el ref.
 */

/** Proyecto Supabase de staging ("raca rifas"). */
export const STAGING_REF = 'zghuxizexhxvlvauyoyq'

/**
 * Ref del proyecto en una URL de conexión de Postgres de Supabase, o null si no se reconoce. Si el usuario
 * (`postgres.<ref>`) y el host (`db.<ref>.supabase.co`) dan ref, deben coincidir (si no, null).
 */
export function dbUrlRef(dbUrl: string): string | null {
  let u: URL
  try {
    u = new URL(dbUrl)
  } catch {
    return null
  }
  let user: string
  try {
    user = decodeURIComponent(u.username)
  } catch {
    return null
  }
  const fromUser = /^postgres\.([a-z0-9]{20})$/.exec(user)?.[1]
  const fromHost = /^db\.([a-z0-9]{20})\.supabase\.co$/.exec(u.hostname)?.[1]
  if (fromUser && fromHost && fromUser !== fromHost) return null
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

/** Ref de proyecto válido de Supabase (20 caracteres [a-z0-9]). */
export const REF_RE = /^[a-z0-9]{20}$/

/** Valor de variable de entorno: vacío o solo espacios cuenta como no definido. */
export function envValue(env: Record<string, string | undefined>, name: string): string | undefined {
  const v = env[name]
  return v === undefined || v.trim() === '' ? undefined : v.trim()
}

/**
 * Guarda de las herramientas de producción (`prod:preflight`, `prod:superadmin`, `prod:db-push`): exige
 * `prodRef` (PROD_REF de `.env.prod-ops`) y que CADA URL que use la herramienta (URLs de BD y SUPABASE_URL)
 * sea de ese proyecto. Además `prodRef` no puede ser el de STAGING, salvo `allowStaging` (bandera
 * `--allow-staging`, solo para probar las herramientas de lectura). Nunca incluye URLs ni refs en el mensaje.
 */
export function assertProdTarget(target: {
  prodRef: string | undefined
  dbUrls?: readonly { name: string; url: string }[]
  apiUrl?: string
  allowStaging?: boolean
}): void {
  if (!target.prodRef || !REF_RE.test(target.prodRef)) {
    throw new Error('Falta PROD_REF (ref de 20 caracteres del proyecto de producción, en .env.prod-ops): no se ejecuta.')
  }
  if (target.prodRef === STAGING_REF && !target.allowStaging) {
    throw new Error('PROD_REF es el proyecto de STAGING, no producción: no se ejecuta (--allow-staging solo para pruebas de lectura).')
  }
  const urls = [...(target.dbUrls ?? []).map((d) => ({ name: d.name, ref: dbUrlRef(d.url) }))]
  if (target.apiUrl !== undefined) urls.push({ name: 'SUPABASE_URL', ref: apiUrlRef(target.apiUrl) })
  if (urls.length === 0) throw new Error('No hay ninguna URL de destino que verificar: no se ejecuta.')
  for (const u of urls) {
    if (u.ref === null) throw new Error(`No se reconoce el proyecto de Supabase de ${u.name}: no se ejecuta.`)
    if (u.ref !== target.prodRef) throw new Error(`${u.name} no es el proyecto de PROD_REF: no se ejecuta.`)
  }
}
