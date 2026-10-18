/**
 * Verificaciones de solo lectura de la BD de producción (Plan 5, Task 9). La lógica vive aquí (pura, con la
 * consulta inyectada) y `scripts/prod-preflight.ts` la ejecuta dentro de `begin read only`.
 *
 * - `pre` (antes de `db:push`): versión de Postgres, extensiones, migraciones aplicadas, esquema public vacío
 *   y FKs entre clientes que 0027 vuelve compuestas (vacías en una BD nueva).
 * - `post` (después): todas las migraciones del repo aplicadas, EXECUTE de funciones según
 *   `lib/db/function-privileges.ts`, RLS en todas las tablas de public, trabajos de pg_cron como los definen las
 *   migraciones y sin el cliente `demo` del seed.
 *
 * Ningún mensaje incluye la URL de conexión ni secretos.
 */
import {
  FUNCTION_DEFAULT_PRIVILEGES_SQL,
  PUBLIC_FUNCTION_PRIVILEGES_SQL,
  functionPrivilegeProblems,
  type FunctionPrivilegeRow,
} from '../db/function-privileges'

export type Status = 'ok' | 'aviso' | 'falla'
export type CheckResult = { status: Status; title: string; detail?: string }
export type Mode = 'pre' | 'post'
/** Ejecuta SQL estático (sin parámetros) y devuelve las filas. */
export type Query = (text: string) => Promise<Record<string, unknown>[]>

/** Extensiones que usan las migraciones: pgcrypto (`extensions.gen_random_bytes`), pg_cron (0012), unaccent (0031). */
export const EXTENSIONS = ['pgcrypto', 'pg_cron', 'unaccent'] as const
/** Postgres mínimo: `on delete set null (col)` (0015/0027) es de PG 15. */
export const MIN_PG_MAJOR = 15

// --- Helpers puros ---------------------------------------------------------------------------------

/** Versión de migración como la registra la CLI de Supabase: el prefijo numérico del archivo (`0001_core.sql` → `0001`). */
export function migrationVersions(files: readonly string[]): string[] {
  return files
    .map((f) => /^(\d+)_.*\.sql$/.exec(f)?.[1])
    .filter((v): v is string => !!v)
    .sort()
}

/** Lista compacta de versiones: `0001…0005, 0007` (rangos de consecutivas). */
export function compactVersions(versions: readonly string[]): string {
  if (versions.length === 0) return 'ninguna'
  const sorted = [...versions].sort()
  const parts: string[] = []
  let start = sorted[0]
  let prev = sorted[0]
  const flush = () => parts.push(start === prev ? start : `${start}…${prev}`)
  for (const v of sorted.slice(1)) {
    if (/^\d+$/.test(v) && /^\d+$/.test(prev) && Number(v) === Number(prev) + 1) {
      prev = v
      continue
    }
    flush()
    start = v
    prev = v
  }
  flush()
  return parts.join(', ')
}

export type CronJob = { jobname: string; schedule: string; command: string }

/**
 * Trabajos de pg_cron que dejan las migraciones, en orden: `cron.schedule('nombre', 'horario', 'comando')` hace
 * upsert por nombre y `cron.unschedule('nombre')` lo quita. Solo la forma con nombre y literales simples.
 */
export function expectedCronJobs(migrations: readonly { name: string; sql: string }[]): CronJob[] {
  const jobs = new Map<string, CronJob>()
  const re = /cron\.(schedule|unschedule)\(\s*'((?:[^']|'')*)'(?:\s*,\s*'((?:[^']|'')*)'\s*,\s*'((?:[^']|'')*)')?\s*\)/g
  const unq = (s: string) => s.replace(/''/g, "'")
  for (const m of [...migrations].sort((a, b) => a.name.localeCompare(b.name))) {
    const code = m.sql.replace(/--[^\n]*/g, '')
    for (const x of code.matchAll(re)) {
      const name = unq(x[2])
      if (x[1] === 'unschedule') jobs.delete(name)
      else if (x[3] !== undefined && x[4] !== undefined) jobs.set(name, { jobname: name, schedule: unq(x[3]), command: unq(x[4]) })
    }
  }
  return [...jobs.values()]
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim()

/** Diferencias entre los trabajos esperados y los de `cron.job` (vacío = coinciden). */
export function cronProblems(expected: readonly CronJob[], actual: readonly (CronJob & { active: boolean })[]): string[] {
  const problems: string[] = []
  for (const e of expected) {
    const a = actual.find((j) => j.jobname === e.jobname)
    if (!a) problems.push(`falta '${e.jobname}'`)
    else {
      if (a.schedule !== e.schedule) problems.push(`'${e.jobname}' con horario '${a.schedule}' (se espera '${e.schedule}')`)
      if (norm(a.command) !== norm(e.command)) problems.push(`'${e.jobname}' con otro comando`)
      if (!a.active) problems.push(`'${e.jobname}' inactivo`)
    }
  }
  for (const a of actual) if (!expected.some((e) => e.jobname === a.jobname)) problems.push(`'${a.jobname}' no está en las migraciones`)
  return problems
}

export type ExtensionRow = { name: string; available: boolean; installed_version: string | null; schema: string | null }

/** Evalúa las extensiones. En `pre` unaccent puede faltar (0031 la crea en `extensions`); en `post` todas instaladas. */
export function extensionResults(rows: readonly ExtensionRow[], hasExtensionsSchema: boolean, mode: Mode): CheckResult[] {
  const out: CheckResult[] = []
  if (!hasExtensionsSchema) out.push({ status: 'falla', title: 'No existe el esquema `extensions` (Supabase lo crea; 0022/0031 lo usan)' })
  for (const name of EXTENSIONS) {
    const r = rows.find((x) => x.name === name)
    const where = r?.installed_version ? `instalada ${r.installed_version} en \`${r.schema}\`` : r?.available ? 'disponible, no instalada' : 'no disponible'
    const title = `Extensión ${name}: ${where}`
    if (!r || !r.available) {
      out.push({ status: 'falla', title, detail: 'El servidor no la ofrece.' })
    } else if (!r.installed_version) {
      if (name === 'unaccent' && mode === 'pre') out.push({ status: 'ok', title, detail: '0031 la crea en `extensions`.' })
      else if (name === 'pg_cron')
        out.push({ status: 'falla', title, detail: 'Habilítala en Database → Extensions → pg_cron antes de aplicar las migraciones (0012).' })
      else out.push({ status: 'falla', title, detail: 'Habilítala en Database → Extensions con el esquema `extensions`.' })
    } else if ((name === 'unaccent' || name === 'pgcrypto') && r.schema !== 'extensions') {
      out.push({
        status: 'falla',
        title,
        detail:
          name === 'unaccent'
            ? '0031 hace `create extension if not exists unaccent with schema extensions` y usa `extensions.unaccent`: fallaría. Muévela con `alter extension unaccent set schema extensions` (o quítala y deja que 0031 la cree).'
            : 'Las migraciones llaman `extensions.gen_random_bytes`: debe estar en el esquema `extensions`.',
      })
    } else {
      out.push({ status: 'ok', title })
    }
  }
  return out
}

// --- SQL de cada verificación ---------------------------------------------------------------------

const EXT_SQL = `select a.name, true as available, a.installed_version, n.nspname as schema
  from pg_available_extensions a
  left join pg_extension e on e.extname = a.name
  left join pg_namespace n on n.oid = e.extnamespace
  where a.name in (${EXTENSIONS.map((e) => `'${e}'`).join(', ')})`

const MIGRATIONS_SQL = `select version from supabase_migrations.schema_migrations order by version`

/** Objetos propios en public (sin los de extensiones). */
const PUBLIC_OBJECTS_SQL = `select
    (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r','p','v','m','S','f')
        and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')) as relations,
    (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')) as functions,
    (select count(*)::int from pg_type t join pg_namespace n on n.oid = t.typnamespace
      where n.nspname = 'public' and t.typtype in ('e','d','c') and t.typrelid = 0
        and not exists (select 1 from pg_depend d where d.objid = t.oid and d.deptype = 'e')) as types`

/**
 * FKs entre clientes que 0027 sustituye por compuestas (x_id, tenant_id), con su misma semántica (MATCH SIMPLE:
 * solo cuenta si ambas columnas tienen valor): filas cuyo padre no existe en el MISMO cliente. Con alguna,
 * `alter table … add constraint` de 0027 fallaría. No se encontraron en el historial las consultas exactas del
 * autor de 0027; éstas comprueban justo lo que validan esas dos constraints.
 */
const FK_CHECKS = [
  {
    label: 'covers.raffle_id → raffles(id, tenant_id)',
    tables: ['covers', 'raffles'],
    sql: `select count(*)::int as n from public.covers c
      where c.raffle_id is not null and c.tenant_id is not null
        and not exists (select 1 from public.raffles r where r.id = c.raffle_id and r.tenant_id = c.tenant_id)`,
  },
  {
    label: 'members.seller_id → sellers(id, tenant_id)',
    tables: ['members', 'sellers'],
    sql: `select count(*)::int as n from public.members m
      where m.seller_id is not null and m.tenant_id is not null
        and not exists (select 1 from public.sellers s where s.id = m.seller_id and s.tenant_id = m.tenant_id)`,
  },
] as const

const RLS_SQL = `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r','p') and not c.relrowsecurity
    and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
  order by 1`

// --- Ejecución -------------------------------------------------------------------------------------

async function scalar<T>(q: Query, text: string, col: string): Promise<T> {
  const [row] = await q(text)
  return row?.[col] as T
}

async function appliedMigrations(q: Query): Promise<string[] | null> {
  const exists = await scalar<boolean>(q, `select to_regclass('supabase_migrations.schema_migrations') is not null as e`, 'e')
  if (!exists) return null
  return (await q(MIGRATIONS_SQL)).map((r) => String(r.version))
}

async function versionCheck(q: Query): Promise<CheckResult> {
  const num = Number(await scalar<string>(q, `select current_setting('server_version_num') as v`, 'v'))
  const text = await scalar<string>(q, `select current_setting('server_version') as v`, 'v')
  const major = Math.floor(num / 10000)
  return major >= MIN_PG_MAJOR
    ? { status: 'ok', title: `Postgres ${text}` }
    : { status: 'falla', title: `Postgres ${text}`, detail: `Se requiere ${MIN_PG_MAJOR} o mayor.` }
}

async function extensionChecks(q: Query, mode: Mode): Promise<CheckResult[]> {
  const rows = (await q(EXT_SQL)) as unknown as ExtensionRow[]
  const hasSchema = await scalar<boolean>(q, `select to_regnamespace('extensions') is not null as e`, 'e')
  return extensionResults(rows, hasSchema, mode)
}

export async function preChecks(q: Query, repoVersions: readonly string[]): Promise<CheckResult[]> {
  const out: CheckResult[] = [await versionCheck(q), ...(await extensionChecks(q, 'pre'))]

  const applied = await appliedMigrations(q)
  if (applied === null) out.push({ status: 'ok', title: 'supabase_migrations.schema_migrations no existe (ninguna migración aplicada)' })
  else if (applied.length === 0) out.push({ status: 'ok', title: 'supabase_migrations.schema_migrations existe, sin versiones aplicadas' })
  else
    out.push({
      status: 'aviso',
      title: `Migraciones ya aplicadas: ${compactVersions(applied)} (${applied.length} de ${repoVersions.length} del repo)`,
      detail: 'Se esperaba una BD nueva. Si ya aplicaste las migraciones, corre `npm run prod:preflight -- --post`.',
    })

  const [o] = await q(PUBLIC_OBJECTS_SQL)
  const total = Number(o.relations) + Number(o.functions) + Number(o.types)
  out.push(
    total === 0
      ? { status: 'ok', title: 'Esquema public vacío' }
      : {
          status: 'falla',
          title: `Esquema public NO vacío (${o.relations} tablas/vistas/secuencias, ${o.functions} funciones, ${o.types} tipos)`,
          detail: 'Producción debe empezar vacía. ¿Es el proyecto correcto? ¿Ya se aplicaron migraciones (usa --post)?',
        },
  )

  for (const fk of FK_CHECKS) {
    const present = await scalar<boolean>(
      q,
      `select ${fk.tables.map((t) => `to_regclass('public.${t}') is not null`).join(' and ')} as e`,
      'e',
    )
    if (!present) {
      out.push({ status: 'ok', title: `FK entre clientes ${fk.label}: sin tablas (vacía)` })
      continue
    }
    const n = await scalar<number>(q, fk.sql, 'n')
    out.push(
      n === 0
        ? { status: 'ok', title: `FK entre clientes ${fk.label}: 0 filas de otro cliente` }
        : { status: 'falla', title: `FK entre clientes ${fk.label}: ${n} filas apuntan a otro cliente`, detail: '0027 fallaría al crear la FK compuesta.' },
    )
  }
  return out
}

export async function postChecks(q: Query, repoVersions: readonly string[], expectedJobs: readonly CronJob[]): Promise<CheckResult[]> {
  const out: CheckResult[] = [await versionCheck(q), ...(await extensionChecks(q, 'post'))]

  const applied = await appliedMigrations(q)
  if (applied === null) out.push({ status: 'falla', title: 'supabase_migrations.schema_migrations no existe: no se aplicó ninguna migración' })
  else {
    const missing = repoVersions.filter((v) => !applied.includes(v))
    const extra = applied.filter((v) => !repoVersions.includes(v))
    const last = repoVersions[repoVersions.length - 1]
    if (missing.length === 0 && extra.length === 0)
      out.push({ status: 'ok', title: `Migraciones ${repoVersions[0]}…${last} aplicadas (${applied.length})` })
    else
      out.push({
        status: 'falla',
        title: 'Migraciones no coinciden con el repo',
        detail: [missing.length ? `faltan: ${compactVersions(missing)}` : '', extra.length ? `aplicadas y no en el repo: ${compactVersions(extra)}` : '']
          .filter(Boolean)
          .join('; '),
      })
  }

  const fnRows = (await q(PUBLIC_FUNCTION_PRIVILEGES_SQL)) as unknown as FunctionPrivilegeRow[]
  const p = functionPrivilegeProblems(fnRows)
  const fnIssues = [
    p.anonExecutable.length ? `anon ejecuta: ${p.anonExecutable.join(', ')}` : '',
    p.authenticatedNotAllowed.length ? `authenticated ejecuta fuera de la allowlist: ${p.authenticatedNotAllowed.join(', ')}` : '',
    p.missing.length ? `faltan: ${p.missing.join(', ')}` : '',
    p.notExecutable.length ? `authenticated no ejecuta: ${p.notExecutable.join(', ')}` : '',
    p.superNotDefiner.length ? `sin security definer: ${p.superNotDefiner.join(', ')}` : '',
    p.unexpectedOverloads.length ? `sobrecargas no listadas en ALLOWED_OVERLOADS: ${p.unexpectedOverloads.join(', ')}` : '',
  ].filter(Boolean)
  out.push(
    fnIssues.length === 0 && fnRows.length > 0
      ? { status: 'ok', title: `EXECUTE de ${fnRows.length} funciones de public según la política (lib/db/function-privileges.ts)` }
      : { status: 'falla', title: 'EXECUTE de funciones fuera de la política', detail: fnIssues.join('; ') || 'No hay funciones en public.' },
  )

  const [d] = await q(FUNCTION_DEFAULT_PRIVILEGES_SQL)
  out.push(
    d.global_revoked && !d.global_public && !d.schema_grant
      ? { status: 'ok', title: 'Default privileges: funciones nuevas sin EXECUTE para PUBLIC/anon/authenticated' }
      : { status: 'falla', title: 'Default privileges de funciones permiten EXECUTE a PUBLIC/anon/authenticated', detail: 'Revisa 0003.' },
  )

  const noRls = (await q(RLS_SQL)).map((r) => String(r.relname))
  out.push(
    noRls.length === 0
      ? { status: 'ok', title: 'RLS activo en todas las tablas de public' }
      : { status: 'falla', title: 'Tablas de public sin RLS', detail: noRls.join(', ') },
  )

  const cronReady = await scalar<boolean>(q, `select to_regclass('cron.job') is not null as e`, 'e')
  if (!cronReady) out.push({ status: 'falla', title: 'No existe cron.job (pg_cron no está habilitado)' })
  else {
    const jobs = (await q(`select jobname, schedule, command, active from cron.job order by jobname`)) as unknown as (CronJob & { active: boolean })[]
    const problems = cronProblems(expectedJobs, jobs)
    out.push(
      problems.length === 0
        ? { status: 'ok', title: `pg_cron: ${expectedJobs.map((j) => `${j.jobname} (${j.schedule})`).join(', ')} activos` }
        : { status: 'falla', title: 'pg_cron no coincide con las migraciones', detail: problems.join('; ') },
    )
  }

  const tenantsReady = await scalar<boolean>(q, `select to_regclass('public.tenants') is not null as e`, 'e')
  const demo = tenantsReady ? await scalar<boolean>(q, `select exists (select 1 from public.tenants where slug = 'demo') as e`, 'e') : false
  out.push(
    demo
      ? { status: 'falla', title: "Existe el cliente 'demo': se aplicó el seed", detail: 'El seed (npm run db:seed) nunca va en producción.' }
      : { status: 'ok', title: "Sin cliente 'demo' (seed no aplicado)" },
  )
  return out
}

const LABEL: Record<Status, string> = { ok: 'OK   ', aviso: 'AVISO', falla: 'FALLA' }

/** Reporte en texto (español) y si hubo fallas. */
export function formatReport(mode: Mode, results: readonly CheckResult[]): { text: string; failed: boolean } {
  const lines = results.map((r) => `[${LABEL[r.status]}] ${r.title}${r.detail ? `\n         ${r.detail}` : ''}`)
  const count = (s: Status) => results.filter((r) => r.status === s).length
  const failed = count('falla') > 0
  const phase = mode === 'pre' ? 'antes de migrar' : 'después de migrar'
  lines.push(
    '',
    `Resumen (${phase}): ${count('ok')} OK, ${count('aviso')} avisos, ${count('falla')} fallas.`,
    failed
      ? 'RESULTADO: NO LISTO. Corrige las fallas antes de continuar con la bitácora (docs/GO-LIVE.md).'
      : mode === 'pre'
        ? 'RESULTADO: listo para aplicar las migraciones (npm run db:push).'
        : 'RESULTADO: base de producción verificada.',
  )
  return { text: lines.join('\n'), failed }
}
