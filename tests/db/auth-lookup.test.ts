import { afterAll, describe, expect, test } from 'vitest'
import { createUser, sql } from './helpers'

afterAll(async () => {
  await sql.end()
})

describe('auth_user_id_by_email', () => {
  test('encuentra por correo sin distinguir mayúsculas; desconocido o null → null', async () => {
    const u = await createUser()
    try {
      const email = `TEST+${u.id}@Example.Test`
      const [hit] = await sql`select auth_user_id_by_email(${` ${email} `}) as id`
      expect(hit.id).toBe(u.id)
      const [miss] = await sql`select auth_user_id_by_email(${'nadie@example.test'}) as id`
      expect(miss.id).toBeNull()
      const [nul] = await sql`select auth_user_id_by_email(null) as id`
      expect(nul.id).toBeNull()
    } finally {
      await u.cleanup()
    }
  })

  test('solo service_role puede ejecutarla', async () => {
    const [r] = await sql`select
      has_function_privilege('anon', 'public.auth_user_id_by_email(text)', 'execute') as anon,
      has_function_privilege('authenticated', 'public.auth_user_id_by_email(text)', 'execute') as auth,
      has_function_privilege('service_role', 'public.auth_user_id_by_email(text)', 'execute') as service`
    expect(r).toEqual({ anon: false, auth: false, service: true })
  })
})
