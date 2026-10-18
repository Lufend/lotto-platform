import { describe, expect, test } from 'vitest'
import { STAGING_REF } from './staging-guard'
import { planProdDbPush } from './prod-db-push'

const PROD = 'abcdefghijabcdefghij'
const THIRD = 'zyxwvutsrqzyxwvutsrq'
const pooler = (ref: string) => `postgresql://postgres.${ref}:secreto@aws-0-us-east-1.pooler.supabase.com:5432/postgres`
const env = (o: Record<string, string> = {}) => ({
  PROD_REF: PROD,
  SUPABASE_DB_URL: pooler(PROD),
  PROD_DB_URL: pooler(PROD),
  SUPABASE_URL: `https://${PROD}.supabase.co`,
  ...o,
})
const msgOf = (fn: () => unknown) => {
  try {
    fn()
  } catch (e) {
    return (e as Error).message
  }
  return ''
}

describe('planProdDbPush', () => {
  test('todo de PROD_REF → npm run db:push (y --dry-run se pasa a la CLI)', () => {
    expect(planProdDbPush(env(), [])).toEqual({ npmArgs: ['run', 'db:push'] })
    expect(planProdDbPush(env(), ['--dry-run'])).toEqual({ npmArgs: ['run', 'db:push', '--', '--dry-run'] })
  })

  test('rechazos: staging (sin excepción), PROD_REF faltante, URLs de otro proyecto o entre sí distintas', () => {
    const cases: [Record<string, string>, RegExp][] = [
      [{ PROD_REF: STAGING_REF, SUPABASE_DB_URL: pooler(STAGING_REF), PROD_DB_URL: pooler(STAGING_REF), SUPABASE_URL: `https://${STAGING_REF}.supabase.co` }, /STAGING/],
      [{ PROD_REF: '' }, /Falta PROD_REF/],
      [{ SUPABASE_DB_URL: pooler(THIRD) }, /SUPABASE_DB_URL no es el proyecto de PROD_REF/],
      [{ PROD_DB_URL: pooler(THIRD) }, /PROD_DB_URL no es/],
      [{ SUPABASE_DB_URL: pooler(STAGING_REF) }, /SUPABASE_DB_URL no es/],
      [{ SUPABASE_URL: `https://${THIRD}.supabase.co` }, /SUPABASE_URL no es/],
      [{ SUPABASE_DB_URL: '' }, /Faltan variables: SUPABASE_DB_URL/],
      [{ PROD_DB_URL: '  ' }, /Faltan variables: PROD_DB_URL/],
    ]
    for (const [o, re] of cases) {
      const msg = msgOf(() => planProdDbPush(env(o), []))
      expect(msg).toMatch(re)
      expect(msg).not.toContain('secreto')
    }
    expect(msgOf(() => planProdDbPush(env(), ['--allow-staging']))).toMatch(/no reconocidos/)
  })
})
