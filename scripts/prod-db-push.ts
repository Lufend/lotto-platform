/**
 * Aplica las migraciones a PRODUCCIÓN con guardas (Plan 5, Task 9; ver docs/GO-LIVE.md Fase 2).
 *
 *   npm run prod:db-push [-- --dry-run]
 *
 * Exige `.env.prod-ops` y lo carga con override (los valores del shell no ganan). Valida con
 * lib/ops/prod-db-push.ts (PROD_REF, SUPABASE_DB_URL = PROD_DB_URL = proyecto PROD_REF, nunca staging) y
 * después ejecuta el `npm run db:push` existente. Nunca imprime URLs ni secretos.
 */
import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { config } from 'dotenv'
import { planProdDbPush } from '../lib/ops/prod-db-push'

const ROOT = path.resolve(__dirname, '..')
const ENV_FILE = path.join(ROOT, '.env.prod-ops')

function main(): number {
  if (!existsSync(ENV_FILE)) {
    console.error('No existe .env.prod-ops (copia .env.prod-ops.example y llénalo): no se ejecuta.')
    return 2
  }
  config({ path: ENV_FILE, quiet: true, override: true })
  let npmArgs: string[]
  try {
    npmArgs = planProdDbPush(process.env, process.argv.slice(2)).npmArgs
  } catch (e) {
    console.error((e as Error).message)
    return 2
  }
  console.log('Guardas OK (proyecto PROD_REF). Ejecutando npm run db:push…')
  const res = spawnSync('npm', npmArgs, { cwd: ROOT, stdio: 'inherit', env: process.env })
  if (res.error) {
    console.error(`No se pudo ejecutar npm (${res.error.name}).`)
    return 1
  }
  return res.status ?? 1
}

process.exitCode = main()
