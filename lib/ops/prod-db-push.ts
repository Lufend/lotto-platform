/**
 * `npm run prod:db-push`: guarda antes de `npm run db:push` contra producción (Plan 5, Task 9). Puro: valida y
 * devuelve los argumentos de npm; `scripts/prod-db-push.ts` carga `.env.prod-ops` (con override) y lo ejecuta.
 *
 * Exige PROD_REF (no staging; aquí no hay `--allow-staging`: nunca se escribe en staging), SUPABASE_DB_URL (la
 * que usa `db:push`) y PROD_DB_URL (la del preflight), ambas del proyecto PROD_REF —y por tanto el mismo—, y
 * SUPABASE_URL también si está definida. Único argumento aceptado: `--dry-run` (se pasa a `supabase db push`).
 */
import { assertProdTarget, envValue } from './staging-guard'

export const PUSH_USAGE = 'Uso: npm run prod:db-push [-- --dry-run]'

export function planProdDbPush(env: Record<string, string | undefined>, argv: readonly string[]): { npmArgs: string[] } {
  const unknown = argv.filter((a) => a !== '--dry-run')
  if (unknown.length) throw new Error(`Argumentos no reconocidos: ${unknown.join(' ')}. ${PUSH_USAGE}`)
  const pushUrl = envValue(env, 'SUPABASE_DB_URL')
  const prodDbUrl = envValue(env, 'PROD_DB_URL')
  const missing = [!pushUrl && 'SUPABASE_DB_URL', !prodDbUrl && 'PROD_DB_URL'].filter(Boolean)
  if (missing.length) throw new Error(`Faltan variables: ${missing.join(', ')} (.env.prod-ops).`)
  assertProdTarget({
    prodRef: envValue(env, 'PROD_REF'),
    dbUrls: [
      { name: 'SUPABASE_DB_URL', url: pushUrl! },
      { name: 'PROD_DB_URL', url: prodDbUrl! },
    ],
    apiUrl: envValue(env, 'SUPABASE_URL'),
  })
  return { npmArgs: ['run', 'db:push', ...(argv.includes('--dry-run') ? ['--', '--dry-run'] : [])] }
}
