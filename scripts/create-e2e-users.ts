/**
 * Crea o actualiza (idempotente) los usuarios de prueba E2E del panel en el cliente `demo`:
 * - E2E_ADMIN_EMAIL  (admin del cliente demo)
 * - E2E_SELLER_EMAIL (vendedor ligado a "Vendedor 1")
 * - E2E_OUTSIDER_EMAIL (sin membresía en demo)
 * - E2E_SUPER_EMAIL  (superadmin de la plataforma: membresía global `tenant_id is null`)
 * Usa el service role (Auth admin API) y SUPABASE_DB_URL. Las contraseñas existentes en .env.test se
 * conservan; solo se generan si faltan. Escribe las 8 variables en .env.test y .env.local.
 * Nunca imprime contraseñas ni claves. Uso: npm run e2e:users (re-ejecutar tras `npm run db:seed`).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { config } from 'dotenv'
import postgres from 'postgres'
import { createClient } from '@supabase/supabase-js'

const ROOT = path.resolve(__dirname, '..')
const ENV_FILES = ['.env.test', '.env.local'].map((f) => path.join(ROOT, f))
config({ path: ENV_FILES[0], quiet: true })

type Kind = 'ADMIN' | 'SELLER' | 'OUTSIDER' | 'SUPER'
const DEFAULT_EMAIL: Record<Kind, string> = {
  ADMIN: 'e2e-admin@demo.test',
  SELLER: 'e2e-seller@demo.test',
  OUTSIDER: 'e2e-outsider@demo.test',
  SUPER: 'e2e-super@demo.test',
}

function need(name: string): string {
  const v = process.env[name]
  if (!v) {
    console.error(`Falta ${name} (.env.test)`)
    process.exit(1)
  }
  return v
}

const sql = postgres(need('SUPABASE_DB_URL'), { max: 1, onnotice: () => {} })
const admin = createClient(need('SUPABASE_URL'), need('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
})

/** Contraseña aleatoria (24 caracteres, con mayúscula, minúscula, dígito y símbolo). */
function randomPassword(): string {
  return `${randomBytes(18).toString('base64url')}aA1!`
}

/** Crea el usuario (correo confirmado) o le fija la contraseña si ya existe. Devuelve su id. */
async function ensureUser(email: string, password: string): Promise<string> {
  const [existing] = await sql<{ id: string }[]>`select id from auth.users where lower(email) = lower(${email}) limit 1`
  if (existing) {
    const { error } = await admin.auth.admin.updateUserById(existing.id, { password, email_confirm: true, ban_duration: 'none' })
    if (error) throw new Error(`No se pudo actualizar ${email}: ${error.code ?? error.status}`)
    return existing.id
  }
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  if (error || !data.user) throw new Error(`No se pudo crear ${email}: ${error?.code ?? error?.status}`)
  return data.user.id
}

/** Sustituye o agrega `KEY=valor` en un archivo .env, conservando el resto. */
function upsertEnv(file: string, values: Record<string, string>) {
  let text = existsSync(file) ? readFileSync(file, 'utf8') : ''
  for (const [key, value] of Object.entries(values)) {
    const line = `${key}=${value}`
    const re = new RegExp(`^${key}=.*$`, 'm')
    if (re.test(text)) text = text.replace(re, () => line)
    else text += (text === '' || text.endsWith('\n') ? '' : '\n') + line + '\n'
  }
  writeFileSync(file, text, { mode: 0o600 })
}

async function main() {
  const [tenant] = await sql<{ id: string }[]>`select id from tenants where slug = 'demo'`
  if (!tenant) throw new Error('No existe el cliente demo: ejecuta npm run db:seed')
  const [seller] = await sql<{ id: string }[]>`
    select id from sellers where tenant_id = ${tenant.id} and name = 'Vendedor 1' order by sort_order limit 1`
  if (!seller) throw new Error('No existe "Vendedor 1" en demo: ejecuta npm run db:seed')

  const env: Record<string, string> = {}
  const ids = {} as Record<Kind, string>
  for (const kind of ['ADMIN', 'SELLER', 'OUTSIDER', 'SUPER'] as const) {
    const email = (process.env[`E2E_${kind}_EMAIL`] || DEFAULT_EMAIL[kind]).trim().toLowerCase()
    const password = process.env[`E2E_${kind}_PASSWORD`] || randomPassword()
    ids[kind] = await ensureUser(email, password)
    env[`E2E_${kind}_EMAIL`] = email
    env[`E2E_${kind}_PASSWORD`] = password
  }

  const conflict = sql`(user_id, coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid))`
  await sql.begin(async (tx) => {
    await tx`
      insert into members (user_id, tenant_id, role, seller_id) values (${ids.ADMIN}, ${tenant.id}, 'admin', null)
      on conflict ${conflict} do update set role = 'admin', seller_id = null`
    await tx`
      insert into members (user_id, tenant_id, role, seller_id) values (${ids.SELLER}, ${tenant.id}, 'seller', ${seller.id})
      on conflict ${conflict} do update set role = 'seller', seller_id = excluded.seller_id`
    // Sin acceso a demo ni superadmin; tampoco membresías superadmin para los otros dos.
    await tx`delete from members where user_id = ${ids.OUTSIDER} and (tenant_id = ${tenant.id} or tenant_id is null)`
    await tx`delete from members where user_id in (${ids.ADMIN}, ${ids.SELLER}) and tenant_id is null`
    // Superadmin de plataforma (modelo de 0001/0024: role 'superadmin' con tenant_id null), sin membresías de cliente.
    await tx`
      insert into members (user_id, tenant_id, role, seller_id) values (${ids.SUPER}, null, 'superadmin', null)
      on conflict ${conflict} do nothing`
    await tx`delete from members where user_id = ${ids.SUPER} and tenant_id is not null`
  })

  for (const file of ENV_FILES) upsertEnv(file, env)
  console.log('Usuarios E2E listos (admin, seller, outsider, super). Credenciales guardadas en .env.test y .env.local.')
}

main()
  .catch((e: unknown) => {
    console.error('Error creando usuarios E2E:', e instanceof Error ? e.message : 'desconocido')
    process.exitCode = 1
  })
  .finally(() => sql.end())
