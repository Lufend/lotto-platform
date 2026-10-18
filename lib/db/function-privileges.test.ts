import { describe, expect, test } from 'vitest'
import { ADMIN_FNS, AUTHENTICATED_ALLOW, SUPER_FNS, expectedSignatures, functionPrivilegeProblems, type FunctionPrivilegeRow } from './function-privileges'

const ok = (): FunctionPrivilegeRow[] => [
  ...ADMIN_FNS.map((proname) => ({ proname, prosecdef: false, anon: false, auth: true })),
  ...SUPER_FNS.map((proname) => ({ proname, prosecdef: true, anon: false, auth: true })),
  { proname: 'auth_role', prosecdef: false, anon: false, auth: true },
  { proname: 'reserve_tickets', prosecdef: true, anon: false, auth: false },
]

describe('functionPrivilegeProblems', () => {
  test('la política completa no tiene problemas', () => {
    expect(functionPrivilegeProblems(ok())).toEqual({
      anonExecutable: [], authenticatedNotAllowed: [], missing: [], notExecutable: [], superNotDefiner: [], unexpectedOverloads: [],
    })
    expect(AUTHENTICATED_ALLOW).toContain('auth_seller_id')
  })

  test('detecta anon, authenticated fuera de la allowlist, faltantes, sin EXECUTE y super sin definer', () => {
    const rows = ok().filter((r) => r.proname !== 'admin_release' && r.proname !== 'super_metrics')
    rows.push({ proname: 'reserve_tickets', prosecdef: true, anon: true, auth: true })
    rows.push({ proname: 'admin_comment', prosecdef: false, anon: false, auth: false })
    rows.push({ proname: 'super_get_tenant', prosecdef: false, anon: false, auth: true })
    const p = functionPrivilegeProblems(rows)
    expect(p.anonExecutable).toEqual(['reserve_tickets'])
    expect(p.authenticatedNotAllowed).toEqual(['reserve_tickets'])
    expect(p.missing).toEqual(['admin_release', 'super_metrics'])
    expect(p.notExecutable).toEqual(['admin_comment'])
    expect(p.superNotDefiner).toEqual(['super_get_tenant'])
    expect(p.unexpectedOverloads).toEqual(['admin_comment', 'super_get_tenant'])
  })

  test('expectedSignatures: un nombre por función sin sobrecargas listadas', () => {
    expect(expectedSignatures(['b', 'a'])).toEqual(['a', 'b'])
  })
})
