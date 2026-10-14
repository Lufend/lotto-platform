import 'server-only'
import { cookies } from 'next/headers'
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

/** Cliente de servidor con la sesión del usuario (cookies), para Server Components y Route Handlers. */
export async function createServerSupabase() {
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
