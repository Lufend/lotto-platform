import { afterAll, describe, expect, test } from 'vitest'
import { sql } from './helpers'

afterAll(async () => {
  await sql.end()
})

const ADMIN_FNS = [
  'admin_mark_paid', 'admin_release', 'admin_reassign', 'admin_comment', 'admin_manual_reserve',
  'admin_review_proof', 'admin_dashboard', 'admin_list_tickets', 'admin_list_proofs',
  'admin_upsert_raffle', 'admin_update_tenant', 'admin_upsert_seller', 'admin_delete_seller',
  'admin_set_raffle_sellers', 'admin_upsert_payment_account', 'admin_delete_payment_account',
  'admin_upsert_cover', 'admin_delete_cover', 'admin_reorder', 'admin_update_contact', 'admin_set_contact_blocked',
  'admin_export_tickets', 'admin_remove_member', 'admin_raffle_sold_counts',
  'admin_roulette_spin', 'admin_set_winner', 'admin_clear_winner',
]
const SUPER_FNS = [
  'is_superadmin', 'super_list_tenants', 'super_create_tenant', 'super_set_tenant_status', 'super_add_domain',
  'super_remove_domain', 'super_set_primary_domain', 'super_mark_domain_verified', 'super_metrics', 'super_add_member',
  'super_get_tenant',
]
const ALLOW = ['auth_role', 'auth_seller_id', ...ADMIN_FNS, ...SUPER_FNS]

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

  test('todas las funciones de public: anon sin EXECUTE; authenticated solo allowlist', async () => {
    const rows = await sql`select p.proname,
        has_function_privilege('anon', p.oid, 'execute') as anon,
        has_function_privilege('authenticated', p.oid, 'execute') as auth
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')`
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.filter((r) => r.anon).map((r) => r.proname)).toEqual([])
    expect(rows.filter((r) => r.auth && !ALLOW.includes(r.proname)).map((r) => r.proname)).toEqual([])
  })

  test('cada super_* (e is_superadmin) existe, es security definer y authenticated puede ejecutarla (anon no)', async () => {
    const rows = await sql`select p.proname, p.prosecdef,
        has_function_privilege('anon', p.oid, 'execute') as anon,
        has_function_privilege('authenticated', p.oid, 'execute') as auth
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = any(${SUPER_FNS})`
    expect(rows.map((r) => r.proname).sort()).toEqual([...SUPER_FNS].sort())
    expect(rows.every((r) => r.auth && !r.anon && r.prosecdef)).toBe(true)
  })

  test('cada admin_* existe y authenticated puede ejecutarla (anon no)', async () => {
    const rows = await sql`select p.proname,
        has_function_privilege('anon', p.oid, 'execute') as anon,
        has_function_privilege('authenticated', p.oid, 'execute') as auth
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = any(${ADMIN_FNS})`
    expect(rows.map((r) => r.proname).sort()).toEqual([...ADMIN_FNS].sort())
    expect(rows.every((r) => r.auth && !r.anon)).toBe(true)
  })
})
