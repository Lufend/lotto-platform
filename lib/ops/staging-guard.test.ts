import { describe, expect, test } from 'vitest'
import { STAGING_REF, apiUrlRef, assertStaging, dbUrlRef } from './staging-guard'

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
