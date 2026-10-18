import { describe, expect, test } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { ADMIN_FNS, SUPER_FNS } from '../db/function-privileges'
import {
  compactVersions,
  cronProblems,
  expectedCronJobs,
  extensionResults,
  formatReport,
  migrationVersions,
  postChecks,
  preChecks,
  type ExtensionRow,
  type Query,
} from './prod-preflight'

const MIG_DIR = path.resolve(__dirname, '../../supabase/migrations')

describe('helpers', () => {
  test('migrationVersions toma el prefijo numérico y ordena', () => {
    expect(migrationVersions(['0002_rls.sql', '0001_core.sql', 'README.md', 'x.sql'])).toEqual(['0001', '0002'])
  })

  test('compactVersions agrupa consecutivas', () => {
    expect(compactVersions([])).toBe('ninguna')
    expect(compactVersions(['0003', '0001', '0002', '0005', '0007', '0008'])).toBe('0001…0003, 0005, 0007…0008')
  })

  test('expectedCronJobs: schedule hace upsert, unschedule quita, ignora comentarios', () => {
    const jobs = expectedCronJobs([
      { name: '0002.sql', sql: "select cron.schedule('a', '*/10 * * * *', 'select 2');\nselect cron.unschedule('b');" },
      { name: '0001.sql', sql: "select cron.schedule('a', '*/5 * * * *', 'select 1');\nselect cron.schedule('b','0 3 * * *','select ''x''');\n-- cron.schedule('c', '1 * * * *', 'no')" },
    ])
    expect(jobs).toEqual([{ jobname: 'a', schedule: '*/10 * * * *', command: 'select 2' }])
  })

  test('expectedCronJobs de las migraciones reales', () => {
    const files = readdirSync(MIG_DIR).filter((f) => f.endsWith('.sql'))
    const jobs = expectedCronJobs(files.map((name) => ({ name, sql: readFileSync(path.join(MIG_DIR, name), 'utf8') })))
    expect(jobs.map((j) => j.jobname).sort()).toEqual(['purge-rate-limits', 'release-expired'])
    expect(jobs.find((j) => j.jobname === 'release-expired')?.schedule).toBe('*/5 * * * *')
  })

  test('cronProblems: faltante, horario, comando, inactivo y sobrante', () => {
    const exp = [
      { jobname: 'a', schedule: '* * * * *', command: 'select 1' },
      { jobname: 'b', schedule: '0 3 * * *', command: 'select 2' },
      { jobname: 'c', schedule: '0 4 * * *', command: 'select 3' },
    ]
    expect(cronProblems(exp, exp.map((j) => ({ ...j, command: `  ${j.command}\n`, active: true })))).toEqual([])
    const p = cronProblems(exp, [
      { jobname: 'a', schedule: '*/2 * * * *', command: 'select 9', active: false },
      { jobname: 'c', schedule: '0 4 * * *', command: 'select 3', active: true },
      { jobname: 'z', schedule: '0 0 * * *', command: 'select 0', active: true },
    ])
    expect(p).toEqual([
      "'a' con horario '*/2 * * * *' (se espera '* * * * *')",
      "'a' con otro comando",
      "'a' inactivo",
      "falta 'b'",
      "'z' no está en las migraciones",
    ])
  })
})

describe('extensionResults', () => {
  const row = (name: string, installed: string | null, schema: string | null): ExtensionRow => ({ name, available: true, installed_version: installed, schema })
  const base = [row('pgcrypto', '1.3', 'extensions'), row('pg_cron', '1.6', 'pg_catalog'), row('unaccent', null, null)]

  test('BD nueva típica de Supabase: todo OK en pre; en post unaccent debe estar', () => {
    expect(extensionResults(base, true, 'pre').every((r) => r.status === 'ok')).toBe(true)
    expect(extensionResults(base, true, 'post').find((r) => r.title.includes('unaccent'))?.status).toBe('falla')
  })

  test('unaccent fuera de extensions → falla que menciona 0031', () => {
    const r = extensionResults([base[0], base[1], row('unaccent', '1.1', 'public')], true, 'pre')
    const u = r.find((x) => x.title.includes('unaccent'))!
    expect(u.status).toBe('falla')
    expect(u.detail).toMatch(/0031/)
  })

  test('pg_cron sin instalar, pgcrypto fuera de extensions, no disponible y sin esquema extensions', () => {
    const r = extensionResults([row('pgcrypto', '1.3', 'public'), row('pg_cron', null, null)], false, 'pre')
    expect(r.filter((x) => x.status === 'falla').map((x) => x.title)).toEqual([
      'No existe el esquema `extensions` (Supabase lo crea; 0022/0031 lo usan)',
      'Extensión pgcrypto: instalada 1.3 en `public`',
      'Extensión pg_cron: disponible, no instalada',
      'Extensión unaccent: no disponible',
    ])
  })
})

/** Consulta simulada: responde por fragmentos del SQL. */
function fakeQuery(answers: [RegExp, Record<string, unknown>[]][]): { q: Query; seen: string[] } {
  const seen: string[] = []
  const q: Query = async (text) => {
    seen.push(text)
    for (const [re, rows] of answers) if (re.test(text)) return rows
    throw new Error(`consulta no simulada: ${text.slice(0, 80)}`)
  }
  return { q, seen }
}

const commonAnswers = (opts: { applied: string[] | null }): [RegExp, Record<string, unknown>[]][] => [
  [/server_version_num/, [{ v: '170006' }]],
  [/server_version'/, [{ v: '17.6' }]],
  [/pg_available_extensions/, [
    { name: 'pgcrypto', available: true, installed_version: '1.3', schema: 'extensions' },
    { name: 'pg_cron', available: true, installed_version: '1.6', schema: 'pg_catalog' },
    { name: 'unaccent', available: true, installed_version: opts.applied ? '1.1' : null, schema: opts.applied ? 'extensions' : null },
  ]],
  [/to_regnamespace\('extensions'\)/, [{ e: true }]],
  [/to_regclass\('supabase_migrations\.schema_migrations'\)/, [{ e: opts.applied !== null }]],
  [/from supabase_migrations\.schema_migrations/, (opts.applied ?? []).map((version) => ({ version }))],
]

describe('preChecks', () => {
  test('BD nueva: todo OK y FKs vacías sin consultar tablas', async () => {
    const { q, seen } = fakeQuery([
      ...commonAnswers({ applied: null }),
      [/as relations/, [{ relations: 0, functions: 0, types: 0 }]],
      [/to_regclass\('public\./, [{ e: false }]],
    ])
    const res = await preChecks(q, ['0001', '0002'])
    expect(res.filter((r) => r.status !== 'ok')).toEqual([])
    expect(res.map((r) => r.title)).toContain('Esquema public vacío')
    expect(seen.some((s) => /from public\.covers/.test(s))).toBe(false)
    expect(formatReport('pre', res).failed).toBe(false)
  })

  test('BD con datos: public no vacío falla, migraciones previas avisan, FK con filas falla', async () => {
    const { q } = fakeQuery([
      ...commonAnswers({ applied: ['0001'] }),
      [/as relations/, [{ relations: 3, functions: 1, types: 0 }]],
      [/to_regclass\('public\./, [{ e: true }]],
      [/from public\.covers/, [{ n: 2 }]],
      [/from public\.members/, [{ n: 0 }]],
    ])
    const res = await preChecks(q, ['0001', '0002'])
    expect(res.find((r) => r.title.startsWith('Migraciones ya aplicadas'))?.status).toBe('aviso')
    expect(res.find((r) => r.title.startsWith('Esquema public NO vacío'))?.status).toBe('falla')
    expect(res.find((r) => r.title.includes('covers.raffle_id'))?.status).toBe('falla')
    expect(res.find((r) => r.title.includes('members.seller_id'))?.status).toBe('ok')
    const rep = formatReport('pre', res)
    expect(rep.failed).toBe(true)
    expect(rep.text).toMatch(/NO LISTO/)
  })
})

describe('postChecks', () => {
  const fnRows = [
    ...ADMIN_FNS.map((proname) => ({ proname, prosecdef: true, anon: false, auth: true })),
    ...SUPER_FNS.map((proname) => ({ proname, prosecdef: true, anon: false, auth: true })),
  ]
  const jobs = [{ jobname: 'release-expired', schedule: '*/5 * * * *', command: 'select public.release_expired()' }]
  const answers = (over: { demo?: boolean; noRls?: string[]; applied?: string[]; anon?: boolean } = {}): [RegExp, Record<string, unknown>[]][] => [
    ...commonAnswers({ applied: over.applied ?? ['0001', '0002'] }),
    [/has_function_privilege/, over.anon ? [...fnRows, { proname: 'reserve_tickets', prosecdef: true, anon: true, auth: false }] : fnRows],
    [/pg_default_acl/, [{ global_revoked: true, global_public: false, schema_grant: false }]],
    [/relrowsecurity/, (over.noRls ?? []).map((relname) => ({ relname }))],
    [/to_regclass\('cron\.job'\)/, [{ e: true }]],
    [/from cron\.job/, [{ ...jobs[0], active: true }]],
    [/to_regclass\('public\.tenants'\)/, [{ e: true }]],
    [/slug = 'demo'/, [{ e: over.demo ?? false }]],
  ]

  test('producción migrada correctamente: todo OK', async () => {
    const res = await postChecks(fakeQuery(answers()).q, ['0001', '0002'], jobs)
    expect(res.filter((r) => r.status !== 'ok')).toEqual([])
    expect(formatReport('post', res).text).toMatch(/base de producción verificada/)
  })

  test('fallas: migración faltante, anon con EXECUTE, tabla sin RLS y seed demo', async () => {
    const res = await postChecks(fakeQuery(answers({ applied: ['0001'], anon: true, noRls: ['tickets'], demo: true })).q, ['0001', '0002'], jobs)
    const failed = res.filter((r) => r.status === 'falla')
    expect(failed.map((r) => r.title)).toEqual([
      'Migraciones no coinciden con el repo',
      'EXECUTE de funciones fuera de la política',
      'Tablas de public sin RLS',
      "Existe el cliente 'demo': se aplicó el seed",
    ])
    expect(failed[0].detail).toBe('faltan: 0002')
    expect(failed[1].detail).toMatch(/anon ejecuta: reserve_tickets/)
  })
})
