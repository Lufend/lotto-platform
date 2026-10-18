import { describe, expect, test, vi } from 'vitest'
import { STAGING_REF } from './staging-guard'
import {
  createSuperadmin,
  parseSuperadminArgs,
  readSuperadminEnv,
  superAcceptUrl,
  type SuperadminDeps,
  type SuperadminOptions,
} from './create-superadmin'

const PROD = 'abcdefghijabcdefghij'
const env = (ref = PROD, prodRef = ref) => ({ prodRef, supabaseUrl: `https://${ref}.supabase.co`, serviceRoleKey: 'clave-secreta', platformDomain: 'plataforma.mx' })
const opts = (o: Partial<SuperadminOptions> = {}): SuperadminOptions => ({ email: 'yo@plataforma.mx', force: false, allowStaging: false, dryRun: false, ...o })

function deps(o: { supers?: number; userId?: string | null } = {}) {
  return {
    countSuperadmins: vi.fn(async () => o.supers ?? 0),
    findUserId: vi.fn(async () => o.userId ?? null),
    invite: vi.fn(async () => 'nuevo-id'),
    grantSuperadmin: vi.fn(async () => {}),
  } satisfies SuperadminDeps
}

const errorOf = async (p: Promise<unknown>) => {
  try {
    await p
  } catch (e) {
    return (e as Error).message
  }
  return ''
}

describe('parseSuperadminArgs', () => {
  test('correo (normalizado) y banderas', () => {
    expect(parseSuperadminArgs(['--email', ' Yo@Plataforma.MX '])).toEqual(opts())
    expect(parseSuperadminArgs(['--email=yo@plataforma.mx', '--force', '--dry-run', '--allow-staging'])).toEqual(
      opts({ force: true, dryRun: true, allowStaging: true }),
    )
  })

  test('errores: sin correo, correo inválido, repetido, sin valor y argumento desconocido', () => {
    expect(() => parseSuperadminArgs([])).toThrow(/Falta --email/)
    expect(() => parseSuperadminArgs(['--email'])).toThrow(/Falta el correo/)
    expect(() => parseSuperadminArgs(['--email', '--force'])).toThrow(/Falta el correo/)
    expect(() => parseSuperadminArgs(['--email', 'no-es-correo'])).toThrow(/no es válido/)
    expect(() => parseSuperadminArgs(['--email', 'a@b.mx', '--email', 'c@d.mx'])).toThrow(/repetido/)
    expect(() => parseSuperadminArgs(['--email', 'a@b.mx', '--yes'])).toThrow(/no reconocido: --yes/)
  })
})

describe('readSuperadminEnv', () => {
  const full = { PROD_REF: PROD, SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'clave-secreta', PLATFORM_DOMAIN: 'Plataforma.MX' }

  test('lee y normaliza el dominio', () => {
    expect(readSuperadminEnv(full).platformDomain).toBe('plataforma.mx')
    expect(superAcceptUrl('plataforma.mx')).toBe('https://plataforma.mx/super/aceptar')
  })

  test('faltantes y dominio inválido, sin imprimir valores', () => {
    const msg = (() => {
      try {
        readSuperadminEnv({ SUPABASE_SERVICE_ROLE_KEY: 'clave-secreta', SUPABASE_URL: '', PROD_REF: '  ' })
      } catch (e) {
        return (e as Error).message
      }
    })()
    expect(msg).toMatch(/PROD_REF, SUPABASE_URL, PLATFORM_DOMAIN/)
    expect(msg).not.toContain('clave-secreta')
    for (const d of ['https://plataforma.mx', 'plataforma.mx/super', 'localhost', 'panel.localhost', 'sin-punto']) {
      expect(() => readSuperadminEnv({ ...full, PLATFORM_DOMAIN: d })).toThrow(/PLATFORM_DOMAIN/)
    }
  })
})

describe('createSuperadmin', () => {
  test('correo nuevo: invita con redirect a /super/aceptar y da la membresía', async () => {
    const d = deps()
    expect(await createSuperadmin(opts(), env(), d)).toBe('invitación enviada a yo@plataforma.mx')
    expect(d.invite).toHaveBeenCalledWith('yo@plataforma.mx', 'https://plataforma.mx/super/aceptar')
    expect(d.grantSuperadmin).toHaveBeenCalledWith('nuevo-id')
  })

  test('cuenta existente: solo membresía, sin correo', async () => {
    const d = deps({ userId: 'existente' })
    expect(await createSuperadmin(opts(), env(), d)).toBe('ya existía; ahora es superadmin')
    expect(d.invite).not.toHaveBeenCalled()
    expect(d.grantSuperadmin).toHaveBeenCalledWith('existente')
  })

  test('staging se rechaza antes de tocar Supabase; --allow-staging lo permite', async () => {
    const d = deps()
    expect(await errorOf(createSuperadmin(opts(), env(STAGING_REF), d))).toMatch(/STAGING/)
    expect(d.countSuperadmins).not.toHaveBeenCalled()
    expect(await createSuperadmin(opts({ allowStaging: true, dryRun: true }), env(STAGING_REF), d)).toMatch(/^dry-run/)
  })

  test('ya hay superadmin: se niega sin --force (sin escribir); con --force continúa', async () => {
    const d = deps({ supers: 1 })
    expect(await errorOf(createSuperadmin(opts(), env(), d))).toMatch(/Ya existe un superadmin.*--force/)
    expect(d.findUserId).not.toHaveBeenCalled()
    expect(d.invite).not.toHaveBeenCalled()
    expect(d.grantSuperadmin).not.toHaveBeenCalled()
    expect(await createSuperadmin(opts({ force: true }), env(), d)).toBe('invitación enviada a yo@plataforma.mx')
  })

  test('--dry-run valida todo (guardas y lecturas) sin escribir', async () => {
    const nuevo = deps()
    expect(await createSuperadmin(opts({ dryRun: true }), env(), nuevo)).toBe('dry-run: se enviaría invitación a yo@plataforma.mx (sin cambios)')
    const existente = deps({ userId: 'x' })
    expect(await createSuperadmin(opts({ dryRun: true }), env(), existente)).toMatch(/ya existe; se le daría superadmin/)
    for (const d of [nuevo, existente]) {
      expect(d.countSuperadmins).toHaveBeenCalled()
      expect(d.findUserId).toHaveBeenCalled()
      expect(d.invite).not.toHaveBeenCalled()
      expect(d.grantSuperadmin).not.toHaveBeenCalled()
    }
    expect(await errorOf(createSuperadmin(opts({ dryRun: true }), env(), deps({ supers: 2 })))).toMatch(/2 superadmins/)
  })

  test('PROD_REF: SUPABASE_URL de otro proyecto → error antes de tocar Supabase', async () => {
    const d = deps()
    expect(await errorOf(createSuperadmin(opts(), env(PROD, 'zyxwvutsrqzyxwvutsrq'), d))).toMatch(/SUPABASE_URL no es el proyecto de PROD_REF/)
    expect(await errorOf(createSuperadmin(opts({ allowStaging: true }), env(STAGING_REF, PROD), d))).toMatch(/SUPABASE_URL no es/)
    expect(d.countSuperadmins).not.toHaveBeenCalled()
  })

  test('invitación enviada pero falla el rol → mensaje que dice que se envió y que se repita', async () => {
    const d = deps()
    d.grantSuperadmin.mockRejectedValueOnce(new Error('No se pudo dar la membresía superadmin (42501)'))
    const msg = await errorOf(createSuperadmin(opts(), env(), d))
    expect(msg).toMatch(/invitación SÍ se envió a yo@plataforma.mx/)
    expect(msg).toMatch(/Vuelve a correr el mismo comando/)
  })

  test('URL de Supabase irreconocible → error', async () => {
    expect(await errorOf(createSuperadmin(opts(), { ...env(), supabaseUrl: 'http://localhost:54321' }, deps()))).toMatch(/No se reconoce/)
  })
})
