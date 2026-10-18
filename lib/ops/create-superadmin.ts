/**
 * Superadmin inicial de producción (Plan 5, Task 9 paso 5). Lógica pura con dependencias inyectadas para
 * probarla con mocks; `scripts/create-superadmin.ts` la conecta con la Auth admin API de Supabase.
 *
 * Modelo (0001/0024, igual que `scripts/create-e2e-users.ts`): membresía global `members.role = 'superadmin'`
 * con `tenant_id` nulo. Correo nuevo → `inviteUserByEmail` con `redirectTo = https://<PLATFORM_DOMAIN>/super/aceptar`
 * (la plantilla "Invite user" manda `{{ .RedirectTo }}?token_hash=…&type=invite`, que `/super/aceptar` acepta) y
 * después la membresía (la página exige la membresía al definir la contraseña). Cuenta existente → solo la membresía.
 */
import { z } from 'zod'
import { assertProdTarget, envValue } from './staging-guard'
import { SUPER_ACCEPT } from '../super/paths'

export type SuperadminOptions = { email: string; force: boolean; allowStaging: boolean; dryRun: boolean }

export const USAGE = 'Uso: npm run prod:superadmin -- --email <correo> [--force] [--dry-run] [--allow-staging]'

const emailSchema = z.email()

/** Argumentos de la línea de comandos. Lanza con un mensaje en español si no son válidos. */
export function parseSuperadminArgs(argv: readonly string[]): SuperadminOptions {
  const opts: SuperadminOptions = { email: '', force: false, allowStaging: false, dryRun: false }
  let email: string | undefined
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--force') opts.force = true
    else if (a === '--allow-staging') opts.allowStaging = true
    else if (a === '--dry-run') opts.dryRun = true
    else if (a === '--email') {
      if (email !== undefined) throw new Error(`--email repetido. ${USAGE}`)
      email = argv[++i]
      if (email === undefined || email.startsWith('--')) throw new Error(`Falta el correo después de --email. ${USAGE}`)
    } else if (a.startsWith('--email=')) {
      if (email !== undefined) throw new Error(`--email repetido. ${USAGE}`)
      email = a.slice('--email='.length)
    } else throw new Error(`Argumento no reconocido: ${a}. ${USAGE}`)
  }
  if (email === undefined) throw new Error(`Falta --email. ${USAGE}`)
  const normalized = email.trim().toLowerCase()
  if (!emailSchema.safeParse(normalized).success) throw new Error('El correo no es válido.')
  opts.email = normalized
  return opts
}

export type SuperadminEnv = { prodRef: string; supabaseUrl: string; serviceRoleKey: string; platformDomain: string }

const HOST_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/

/** Variables de entorno requeridas (vacías = no definidas; sin imprimir valores). */
export function readSuperadminEnv(env: Record<string, string | undefined>): SuperadminEnv {
  const names = ['PROD_REF', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'PLATFORM_DOMAIN'] as const
  const missing = names.filter((k) => !envValue(env, k))
  if (missing.length) throw new Error(`Faltan variables: ${missing.join(', ')} (.env.prod-ops; ver .env.prod-ops.example).`)
  const platformDomain = envValue(env, 'PLATFORM_DOMAIN')!.toLowerCase()
  if (!HOST_RE.test(platformDomain) || platformDomain.endsWith('.localhost')) {
    throw new Error('PLATFORM_DOMAIN debe ser solo el dominio público de la plataforma (p. ej. plataforma.mx), sin https:// ni ruta.')
  }
  return {
    prodRef: envValue(env, 'PROD_REF')!,
    supabaseUrl: envValue(env, 'SUPABASE_URL')!,
    serviceRoleKey: envValue(env, 'SUPABASE_SERVICE_ROLE_KEY')!,
    platformDomain,
  }
}

/** Destino del enlace de invitación del superadmin. */
export function superAcceptUrl(platformDomain: string): string {
  return `https://${platformDomain}${SUPER_ACCEPT}`
}

/** Operaciones contra Supabase (service role). */
export type SuperadminDeps = {
  /** Cuántas membresías superadmin hay. */
  countSuperadmins(): Promise<number>
  /** Id de la cuenta de Auth con ese correo, o null. */
  findUserId(email: string): Promise<string | null>
  /** Invita (crea la cuenta y manda el correo) y devuelve el id. */
  invite(email: string, redirectTo: string): Promise<string>
  /** Membresía superadmin (idempotente). */
  grantSuperadmin(userId: string): Promise<void>
}

/**
 * Valida guardas y ejecuta. Devuelve la única línea que se imprime. Con `dryRun` hace solo lecturas
 * (cuenta superadmins y busca el correo) y describe lo que haría.
 */
export async function createSuperadmin(opts: SuperadminOptions, env: SuperadminEnv, deps: SuperadminDeps): Promise<string> {
  assertProdTarget({ prodRef: env.prodRef, apiUrl: env.supabaseUrl, allowStaging: opts.allowStaging })
  const redirectTo = superAcceptUrl(env.platformDomain)

  const existing = await deps.countSuperadmins()
  if (existing > 0 && !opts.force) {
    throw new Error(`Ya existe ${existing === 1 ? 'un superadmin' : `${existing} superadmins`}: no se crea otro (usa --force si de verdad hace falta).`)
  }

  const userId = await deps.findUserId(opts.email)
  if (opts.dryRun) {
    return userId
      ? `dry-run: ${opts.email} ya existe; se le daría superadmin (sin cambios)`
      : `dry-run: se enviaría invitación a ${opts.email} (sin cambios)`
  }
  if (userId) {
    await deps.grantSuperadmin(userId)
    return 'ya existía; ahora es superadmin'
  }
  const newId = await deps.invite(opts.email, redirectTo)
  try {
    await deps.grantSuperadmin(newId)
  } catch (e) {
    throw new Error(
      `La invitación SÍ se envió a ${opts.email}, pero no se pudo dar el rol superadmin (${(e as Error).message}). ` +
        'Vuelve a correr el mismo comando: la cuenta ya existe y solo se dará el rol (sin otro correo).',
    )
  }
  return `invitación enviada a ${opts.email}`
}
