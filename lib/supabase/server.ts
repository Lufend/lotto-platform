import 'server-only'
import { cookies } from 'next/headers'
import { connection } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { createServerClient } from '@supabase/ssr'
import { serverEnv } from '@/lib/env'

/** Cliente anónimo sin sesión (lecturas públicas: vistas `public_*`). No toca cookies. */
export function createPublicClient() {
  const env = serverEnv()
  return createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
}

/**
 * Cliente de servidor con la sesión del usuario (cookies), para Server Components, Server Actions y
 * Route Handlers. `connection()`: la sesión es de la request y Supabase Auth usa `Date.now()`
 * (caducidad del token), que Cache Components no admite en un prerender de runtime con cookies.
 */
export async function createServerSupabase() {
  await connection()
  const env = serverEnv()
  const cookieStore = await cookies()
  return createServerClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (list) => {
        try {
          for (const { name, value, options } of list) cookieStore.set(name, value, options)
        } catch {
          // Llamado desde un Server Component: las cookies se refrescan en el proxy/route handler.
        }
      },
    },
  })
}
