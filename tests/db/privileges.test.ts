import { afterAll, describe, expect, test } from 'vitest'
import { sql } from './helpers'
import {
  ADMIN_FNS,
  FUNCTION_DEFAULT_PRIVILEGES_SQL,
  PUBLIC_FUNCTION_PRIVILEGES_SQL,
  SUPER_FNS,
  expectedSignatures,
  functionPrivilegeProblems,
  type FunctionPrivilegeRow,
} from '@/lib/db/function-privileges'

// La política (allowlist y expectativas) vive en lib/db/function-privileges.ts; la comparte
// scripts/prod-preflight.ts --post para que producción se verifique con las mismas reglas.

afterAll(async () => {
  await sql.end()
})

const publicFunctions = async () => (await sql.unsafe(PUBLIC_FUNCTION_PRIVILEGES_SQL)) as unknown as FunctionPrivilegeRow[]

describe('privilegios de funciones', () => {
  test('funciones nuevas en public no son ejecutables por anon/authenticated', async () => {
    class Rollback extends Error {}
    let res: Record<string, boolean> = {}
    try {
      await sql.begin(async (tx) => {
        await tx.unsafe(`create function public.zz_tmp_fn() returns int language sql as 'select 1'`)
        const [r] = await tx`select
          has_function_privilege('anon', 'public.zz_tmp_fn()', 'execute') as anon,
          has_function_privilege('authenticated', 'public.zz_tmp_fn()', 'execute') as auth`
        res = r as unknown as Record<string, boolean>
        throw new Rollback()
      })
    } catch (e) {
      if (!(e instanceof Rollback)) throw e
    }
    expect(res.anon).toBe(false)
    expect(res.auth).toBe(false)
  })

  test('default privileges de postgres: sin EXECUTE a PUBLIC (global) ni a anon/authenticated (public)', async () => {
    const [d] = await sql.unsafe(FUNCTION_DEFAULT_PRIVILEGES_SQL)
    expect(d).toMatchObject({ global_revoked: true, global_public: false, schema_grant: false })
  })

  test('todas las funciones de public: anon sin EXECUTE; authenticated solo allowlist', async () => {
    const rows = await publicFunctions()
    expect(rows.length).toBeGreaterThan(0)
    const p = functionPrivilegeProblems(rows)
    expect(p.anonExecutable).toEqual([])
    expect(p.authenticatedNotAllowed).toEqual([])
  })

  test('cada super_* (e is_superadmin) existe, es security definer y authenticated puede ejecutarla (anon no)', async () => {
    const rows = await publicFunctions()
    const names: readonly string[] = SUPER_FNS
    // Conjunto exacto: cada nombre una vez (más las sobrecargas listadas en ALLOWED_OVERLOADS).
    expect(rows.filter((r) => names.includes(r.proname)).map((r) => r.proname).sort()).toEqual(expectedSignatures(SUPER_FNS))
    const p = functionPrivilegeProblems(rows)
    expect(p.notExecutable.filter((f) => names.includes(f))).toEqual([])
    expect(p.superNotDefiner).toEqual([])
    expect(p.anonExecutable).toEqual([])
  })

  test('cada admin_* existe y authenticated puede ejecutarla (anon no)', async () => {
    const rows = await publicFunctions()
    const names: readonly string[] = ADMIN_FNS
    expect(rows.filter((r) => names.includes(r.proname)).map((r) => r.proname).sort()).toEqual(expectedSignatures(ADMIN_FNS))
    const p = functionPrivilegeProblems(rows)
    expect(p.notExecutable.filter((f) => names.includes(f))).toEqual([])
    expect(p.anonExecutable).toEqual([])
  })
})
