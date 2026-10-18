/**
 * Política de EXECUTE de las funciones de `public` (fuente única). La usan la prueba
 * `tests/db/privileges.test.ts` y la verificación de producción `scripts/prod-preflight.ts --post`, para que no
 * se desalineen. Puro (sin cliente de BD): la consulta se ejecuta con el cliente de cada llamador.
 *
 * Política: `anon` no ejecuta ninguna función de `public`; `authenticated` solo las de la allowlist; cada
 * `admin_*` y `super_*` (más `is_superadmin`) existe y `authenticated` la ejecuta; las de superadmin son
 * `security definer`. `service_role` no se revisa (las RPC de la API pública se le conceden a propósito).
 */

/** RPC del panel del cliente (authenticated; cada una valida rol y cliente adentro). */
export const ADMIN_FNS = [
  'admin_mark_paid', 'admin_release', 'admin_reassign', 'admin_comment', 'admin_manual_reserve',
  'admin_review_proof', 'admin_dashboard', 'admin_list_tickets', 'admin_list_proofs',
  'admin_upsert_raffle', 'admin_update_tenant', 'admin_upsert_seller', 'admin_delete_seller',
  'admin_set_raffle_sellers', 'admin_upsert_payment_account', 'admin_delete_payment_account',
  'admin_upsert_cover', 'admin_delete_cover', 'admin_reorder', 'admin_update_contact', 'admin_set_contact_blocked',
  'admin_export_tickets', 'admin_remove_member', 'admin_raffle_sold_counts',
  'admin_roulette_spin', 'admin_set_winner', 'admin_clear_winner',
] as const

/** RPC de la plataforma (authenticated + security definer; solo superadmin adentro). */
export const SUPER_FNS = [
  'is_superadmin', 'super_list_tenants', 'super_create_tenant', 'super_set_tenant_status', 'super_add_domain',
  'super_remove_domain', 'super_set_primary_domain', 'super_mark_domain_verified', 'super_metrics', 'super_add_member',
  'super_get_tenant',
] as const

/**
 * Sobrecargas permitidas: número de firmas aceptadas por nombre de admin_* / super_* (por defecto 1). Hoy
 * ninguna tiene sobrecargas; una nueva firma debe listarse aquí a propósito.
 */
export const ALLOWED_OVERLOADS: Readonly<Record<string, number>> = {}

/** Nombres esperados de `list`, repetidos según `ALLOWED_OVERLOADS`, ordenados (comparación exacta con las filas). */
export function expectedSignatures(list: readonly string[]): string[] {
  return list.flatMap((f) => Array<string>(ALLOWED_OVERLOADS[f] ?? 1).fill(f)).sort()
}

/** Únicas funciones de `public` que `authenticated` puede ejecutar (las dos primeras las evalúan las políticas RLS). */
export const AUTHENTICATED_ALLOW: readonly string[] = ['auth_role', 'auth_seller_id', ...ADMIN_FNS, ...SUPER_FNS]

/** Todas las funciones de `public` (sin las de extensiones) con su EXECUTE para anon/authenticated. */
export const PUBLIC_FUNCTION_PRIVILEGES_SQL = `select p.proname, p.prosecdef,
    has_function_privilege('anon', p.oid, 'execute') as anon,
    has_function_privilege('authenticated', p.oid, 'execute') as auth
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')`

export type FunctionPrivilegeRow = { proname: string; prosecdef: boolean; anon: boolean; auth: boolean }

export type FunctionPrivilegeProblems = {
  /** Funciones que anon puede ejecutar (debe estar vacío). */
  anonExecutable: string[]
  /** Funciones fuera de la allowlist que authenticated puede ejecutar (debe estar vacío). */
  authenticatedNotAllowed: string[]
  /** admin_* / super_* esperadas que no existen. */
  missing: string[]
  /** admin_* / super_* (alguna sobrecarga) que authenticated no puede ejecutar. */
  notExecutable: string[]
  /** super_* / is_superadmin (alguna sobrecarga) que no es security definer. */
  superNotDefiner: string[]
  /** admin_* / super_* con más firmas de las permitidas en ALLOWED_OVERLOADS. */
  unexpectedOverloads: string[]
}

const uniqSorted = (xs: string[]) => [...new Set(xs)].sort()

/** Compara las filas de `PUBLIC_FUNCTION_PRIVILEGES_SQL` con la política. Cada lista vacía = cumple. */
export function functionPrivilegeProblems(rows: readonly FunctionPrivilegeRow[]): FunctionPrivilegeProblems {
  const required: readonly string[] = [...ADMIN_FNS, ...SUPER_FNS]
  const superFns: readonly string[] = SUPER_FNS
  const present = new Set(rows.map((r) => r.proname))
  return {
    anonExecutable: uniqSorted(rows.filter((r) => r.anon).map((r) => r.proname)),
    authenticatedNotAllowed: uniqSorted(rows.filter((r) => r.auth && !AUTHENTICATED_ALLOW.includes(r.proname)).map((r) => r.proname)),
    missing: required.filter((f) => !present.has(f)).sort(),
    notExecutable: uniqSorted(rows.filter((r) => required.includes(r.proname) && !r.auth).map((r) => r.proname)),
    superNotDefiner: uniqSorted(rows.filter((r) => superFns.includes(r.proname) && !r.prosecdef).map((r) => r.proname)),
    unexpectedOverloads: required
      .filter((f) => rows.filter((r) => r.proname === f).length > (ALLOWED_OVERLOADS[f] ?? 1))
      .sort(),
  }
}

/**
 * Default privileges de las funciones que cree `postgres` (0003): el default global no da EXECUTE a PUBLIC y el
 * de `public` no da EXECUTE a anon/authenticated. Versión de catálogo (solo lectura) de la prueba que crea una
 * función temporal en `privileges.test.ts`. Devuelve una fila `{ global_revoked, global_public, schema_grant }`.
 */
export const FUNCTION_DEFAULT_PRIVILEGES_SQL = `select
    exists (select 1 from pg_default_acl d
            where d.defaclrole = 'postgres'::regrole and d.defaclnamespace = 0 and d.defaclobjtype = 'f') as global_revoked,
    exists (select 1 from pg_default_acl d, aclexplode(d.defaclacl) a
            where d.defaclrole = 'postgres'::regrole and d.defaclnamespace = 0 and d.defaclobjtype = 'f'
              and a.grantee = 0 and a.privilege_type = 'EXECUTE') as global_public,
    exists (select 1 from pg_default_acl d, aclexplode(d.defaclacl) a
            where d.defaclrole = 'postgres'::regrole and d.defaclnamespace = 'public'::regnamespace
              and d.defaclobjtype = 'f' and a.privilege_type = 'EXECUTE'
              and a.grantee in ('anon'::regrole, 'authenticated'::regrole)) as schema_grant`
