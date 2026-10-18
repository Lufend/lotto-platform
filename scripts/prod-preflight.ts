/**
 * Verificación de solo lectura de la BD de PRODUCCIÓN (Plan 5, Task 9; ver docs/GO-LIVE.md).
 *
 *   npm run prod:preflight            # antes de aplicar las migraciones
 *   npm run prod:preflight -- --post  # después de `npm run db:push`
 *
 * Lee PROD_DB_URL (y SUPABASE_URL, si está, para comprobar que es el mismo proyecto) de `.env.production.local`
 * (no versionado; las variables ya definidas en el entorno tienen prioridad). Nunca imprime la URL ni secretos.
 * Se niega a correr contra el proyecto de staging (lib/ops/staging-guard.ts); `--allow-staging` lo permite solo
 * para probar la herramienta. Todo corre en una transacción `begin read only` que se deshace al final.
 * Sale con código 1 si alguna verificación falla.
 */
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { config } from 'dotenv'
import postgres from 'postgres'
import { assertNotStaging } from '../lib/ops/staging-guard'
import { expectedCronJobs, formatReport, migrationVersions, postChecks, preChecks, type CheckResult } from '../lib/ops/prod-preflight'

const ROOT = path.resolve(__dirname, '..')
const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations')
config({ path: path.join(ROOT, '.env.production.local'), quiet: true })

const KNOWN = new Set(['--post', '--allow-staging'])

/** Mensaje de error sin la URL, el host, el usuario ni la contraseña de la conexión. */
function redact(message: string, url: string): string {
  let out = message
  try {
    const u = new URL(url)
    for (const s of [url, u.password, decodeURIComponent(u.password), u.host, u.hostname, decodeURIComponent(u.username)]) {
      if (s && s.length >= 3) out = out.split(s).join('***')
    }
  } catch {
    out = out.split(url).join('***')
  }
  return out
}

async function main(): Promise<number> {
  const args = process.argv.slice(2)
  const unknown = args.filter((a) => !KNOWN.has(a))
  if (unknown.length) {
    console.error(`Argumentos no reconocidos: ${unknown.join(' ')}. Uso: npm run prod:preflight [-- --post]`)
    return 2
  }
  const mode = args.includes('--post') ? 'post' : 'pre'
  const url = process.env.PROD_DB_URL
  if (!url) {
    console.error('Falta PROD_DB_URL (en .env.production.local; ver .env.production.example).')
    return 2
  }
  try {
    assertNotStaging({ dbUrl: url, apiUrl: process.env.SUPABASE_URL, allowStaging: args.includes('--allow-staging') })
  } catch (e) {
    console.error((e as Error).message)
    return 2
  }
  if (args.includes('--allow-staging')) console.log('Modo de prueba (--allow-staging): el destino puede ser staging.\n')

  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql'))
  const versions = migrationVersions(files)
  const jobs = expectedCronJobs(files.map((name) => ({ name, sql: readFileSync(path.join(MIGRATIONS, name), 'utf8') })))

  const sql = postgres(url, { max: 1, onnotice: () => {}, connect_timeout: 15, prepare: false })
  let results: CheckResult[] = []
  try {
    await sql.begin('read only', async (tx) => {
      await tx`set local statement_timeout = '30s'`
      const q = async (text: string) => (await tx.unsafe(text)) as unknown as Record<string, unknown>[]
      const [ro] = await tx`select current_setting('transaction_read_only') as ro`
      if (ro.ro !== 'on') throw new Error('La transacción no quedó en solo lectura: se aborta.')
      results = mode === 'pre' ? await preChecks(q, versions) : await postChecks(q, versions, jobs)
    })
  } catch (e) {
    const err = e as { code?: string; message?: string }
    console.error(`No se pudo completar la verificación (${err.code ?? 'error'}): ${redact(err.message ?? '', url)}`)
    return 1
  } finally {
    await sql.end({ timeout: 5 })
  }

  console.log(`Verificación de producción (${mode === 'pre' ? 'antes de migrar' : 'después de migrar, --post'}), solo lectura:\n`)
  const report = formatReport(mode, results)
  console.log(report.text)
  return report.failed ? 1 : 0
}

main().then(
  (code) => {
    process.exitCode = code
  },
  (e: unknown) => {
    console.error('Error inesperado:', e instanceof Error ? e.name : 'desconocido')
    process.exitCode = 1
  },
)
