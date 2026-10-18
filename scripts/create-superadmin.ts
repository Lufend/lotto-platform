/**
 * Crea el superadmin inicial de PRODUCCIÓN (uso único; Plan 5, Task 9 paso 5; ver docs/GO-LIVE.md).
 *
 *   npm run prod:superadmin -- --email <correo> [--dry-run] [--force] [--allow-staging]
 *
 * Lee PROD_REF, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY y PLATFORM_DOMAIN de `.env.prod-ops` (no versionado;
 * sus valores reemplazan a los del shell). Se niega si SUPABASE_URL no es del proyecto PROD_REF, si PROD_REF es
 * staging (salvo `--allow-staging`, solo para pruebas) o si ya hay un superadmin (salvo `--force`). `--dry-run` valida todo
 * (argumentos, entorno, guardas, conexión y lecturas) sin escribir ni mandar correos.
 * Imprime solo "invitación enviada a <correo>" / "ya existía; ahora es superadmin". Nunca imprime claves.
 * Lógica y pruebas: lib/ops/create-superadmin.ts.
 */
import path from 'node:path'
import { config } from 'dotenv'
import { createClient } from '@supabase/supabase-js'
import { createSuperadmin, parseSuperadminArgs, readSuperadminEnv, type SuperadminDeps } from '../lib/ops/create-superadmin'

config({ path: path.resolve(__dirname, '..', '.env.prod-ops'), quiet: true, override: true })

const code = (e: { code?: string; status?: number } | null | undefined) => e?.code ?? e?.status ?? 'error'

async function main(): Promise<void> {
  const opts = parseSuperadminArgs(process.argv.slice(2))
  const env = readSuperadminEnv(process.env)
  const db = createClient(env.supabaseUrl, env.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })

  const deps: SuperadminDeps = {
    async countSuperadmins() {
      const { count, error } = await db.from('members').select('id', { count: 'exact', head: true }).is('tenant_id', null).eq('role', 'superadmin')
      if (error) throw new Error(`No se pudo leer members (${code(error)})`)
      return count ?? 0
    },
    async findUserId(email) {
      // 0020: auth_user_id_by_email (solo service_role), la misma búsqueda que usan las invitaciones del panel.
      const { data, error } = await db.rpc('auth_user_id_by_email', { p_email: email })
      if (error) throw new Error(`No se pudo buscar la cuenta (${code(error)})`)
      return typeof data === 'string' ? data : null
    },
    async invite(email, redirectTo) {
      const { data, error } = await db.auth.admin.inviteUserByEmail(email, { redirectTo })
      if (error || !data?.user) throw new Error(`No se pudo enviar la invitación (${code(error)})`)
      return data.user.id
    },
    async grantSuperadmin(userId) {
      const { error } = await db.from('members').insert({ user_id: userId, tenant_id: null, role: 'superadmin' })
      // 23505: ya tenía la membresía global (índice members_user_tenant_uq).
      if (error && error.code !== '23505') throw new Error(`No se pudo dar la membresía superadmin (${code(error)})`)
    },
  }

  console.log(await createSuperadmin(opts, env, deps))
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : 'Error desconocido')
  process.exitCode = 1
})
