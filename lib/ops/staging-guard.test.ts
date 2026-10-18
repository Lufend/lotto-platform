import { describe, expect, test } from 'vitest'
import { STAGING_REF, apiUrlRef, assertProdTarget, assertStaging, dbUrlRef, envValue } from './staging-guard'

const OTHER = 'abcdefghijabcdefghij'
const pooler = (ref: string) => `postgresql://postgres.${ref}:secreto@aws-0-ca-central-1.pooler.supabase.com:5432/postgres`
const direct = (ref: string) => `postgresql://postgres:secreto@db.${ref}.supabase.co:5432/postgres`
const api = (ref: string) => `https://${ref}.supabase.co`

describe('staging-guard', () => {
  test('lee el ref del pooler, de la conexión directa y de SUPABASE_URL', () => {
    expect(dbUrlRef(pooler(STAGING_REF))).toBe(STAGING_REF)
    expect(dbUrlRef(direct(STAGING_REF))).toBe(STAGING_REF)
    expect(dbUrlRef('postgresql://postgres:x@localhost:5432/postgres')).toBeNull()
    expect(dbUrlRef('no es url')).toBeNull()
    expect(apiUrlRef(api(STAGING_REF))).toBe(STAGING_REF)
    expect(apiUrlRef(undefined)).toBeNull()
  })

  test('solo staging pasa; otro proyecto o sin coincidencia con SUPABASE_URL → error sin la URL', () => {
    expect(() => assertStaging(pooler(STAGING_REF), api(STAGING_REF), [])).not.toThrow()
    expect(() => assertStaging(direct(STAGING_REF), api(STAGING_REF), [])).not.toThrow()
    for (const [db, a] of [
      [pooler(OTHER), api(OTHER)],
      [pooler(OTHER), api(STAGING_REF)],
      [pooler(STAGING_REF), api(OTHER)],
      [pooler(STAGING_REF), undefined],
      ['postgresql://postgres:secreto@localhost/postgres', api(STAGING_REF)],
    ] as const) {
      let msg = ''
      try {
        assertStaging(db, a, [])
      } catch (e) {
        msg = (e as Error).message
      }
      expect(msg).toMatch(/no es el proyecto de staging/)
      expect(msg).not.toContain('secreto')
      expect(msg).not.toContain(OTHER)
    }
  })

  test('--i-know-this-is-staging omite la guarda', () => {
    expect(() => assertStaging(pooler(OTHER), api(OTHER), ['--i-know-this-is-staging'])).not.toThrow()
  })
})

describe('dbUrlRef con usuario y host', () => {
  test('usuario postgres.<ref> y host db.<ref> deben coincidir', () => {
    expect(dbUrlRef(`postgresql://postgres.${OTHER}:x@db.${OTHER}.supabase.co:5432/postgres`)).toBe(OTHER)
    expect(dbUrlRef(`postgresql://postgres.${OTHER}:x@db.${STAGING_REF}.supabase.co:5432/postgres`)).toBeNull()
    expect(dbUrlRef('postgresql://%E0%A4%A:x@db.abcdefghijabcdefghij.supabase.co/postgres')).toBeNull()
  })
})

describe('envValue', () => {
  test('vacío o espacios = no definido', () => {
    expect(envValue({ A: '' }, 'A')).toBeUndefined()
    expect(envValue({ A: '   ' }, 'A')).toBeUndefined()
    expect(envValue({}, 'A')).toBeUndefined()
    expect(envValue({ A: ' v ' }, 'A')).toBe('v')
  })
})

describe('assertProdTarget (herramientas de producción)', () => {
  const PROD = OTHER
  const THIRD = 'zyxwvutsrqzyxwvutsrq'
  const msgOf = (fn: () => void) => {
    try {
      fn()
    } catch (e) {
      return (e as Error).message
    }
    return ''
  }
  const db = (url: string, name = 'PROD_DB_URL') => ({ name, url })

  test('todas las URLs del proyecto PROD_REF pasan', () => {
    expect(() => assertProdTarget({ prodRef: PROD, dbUrls: [db(pooler(PROD))] })).not.toThrow()
    expect(() => assertProdTarget({ prodRef: PROD, apiUrl: api(PROD) })).not.toThrow()
    expect(() =>
      assertProdTarget({ prodRef: PROD, dbUrls: [db(pooler(PROD)), db(direct(PROD), 'SUPABASE_DB_URL')], apiUrl: api(PROD) }),
    ).not.toThrow()
  })

  test('sin PROD_REF o con formato inválido → error', () => {
    for (const prodRef of [undefined, '', 'corto', 'ABCDEFGHIJABCDEFGHIJ']) {
      expect(msgOf(() => assertProdTarget({ prodRef, dbUrls: [db(pooler(PROD))] }))).toMatch(/Falta PROD_REF/)
    }
  })

  test('PROD_REF = staging → error, salvo --allow-staging', () => {
    const msg = msgOf(() => assertProdTarget({ prodRef: STAGING_REF, dbUrls: [db(pooler(STAGING_REF))] }))
    expect(msg).toMatch(/STAGING/)
    expect(msg).not.toContain(STAGING_REF)
    expect(() => assertProdTarget({ prodRef: STAGING_REF, dbUrls: [db(pooler(STAGING_REF))], allowStaging: true })).not.toThrow()
  })

  test('cualquier URL de otro proyecto (o irreconocible) → error con el nombre de la variable, sin secretos', () => {
    const cases: [Parameters<typeof assertProdTarget>[0], RegExp][] = [
      [{ prodRef: PROD, dbUrls: [db(pooler(THIRD))] }, /PROD_DB_URL no es el proyecto de PROD_REF/],
      [{ prodRef: PROD, dbUrls: [db(pooler(PROD)), db(pooler(THIRD), 'SUPABASE_DB_URL')] }, /SUPABASE_DB_URL no es/],
      [{ prodRef: PROD, dbUrls: [db(pooler(PROD))], apiUrl: api(THIRD) }, /SUPABASE_URL no es/],
      [{ prodRef: PROD, apiUrl: api(STAGING_REF) }, /SUPABASE_URL no es/],
      [{ prodRef: STAGING_REF, dbUrls: [db(pooler(PROD))], allowStaging: true }, /PROD_DB_URL no es/],
      [{ prodRef: PROD, dbUrls: [db('postgresql://postgres:secreto@localhost/postgres')] }, /No se reconoce .* PROD_DB_URL/],
      [{ prodRef: PROD, apiUrl: 'no es url' }, /No se reconoce .* SUPABASE_URL/],
      [{ prodRef: PROD }, /ninguna URL/],
    ]
    for (const [t, re] of cases) {
      const msg = msgOf(() => assertProdTarget(t))
      expect(msg).toMatch(re)
      expect(msg).not.toContain('secreto')
      expect(msg).not.toContain(THIRD)
      expect(msg).not.toContain(PROD)
    }
  })
})
