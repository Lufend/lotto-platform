import { z } from 'zod'

// Solo servidor: SUPABASE_SERVICE_ROLE_KEY nunca debe importarse desde código cliente.
const schema = z.object({
  SUPABASE_URL: z.string().url(),
  SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  PLATFORM_DOMAIN: z.string().min(1),
})

export type ServerEnv = z.infer<typeof schema>

export function serverEnv(): ServerEnv {
  const parsed = schema.safeParse(process.env)
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((i) => String(i.path[0])))]
    throw new Error(`Variables de entorno faltantes o inválidas: ${names.join(', ')}`)
  }
  return parsed.data
}
