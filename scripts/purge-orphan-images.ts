/**
 * Imágenes huérfanas de `public-assets` (> 24 h, sin referencia; ver `orphan_public_images`, 0027).
 * Por defecto solo lista (dry run). Lee SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY del archivo
 * DOTENV_CONFIG_PATH (por defecto .env.test); nunca los imprime.
 *
 * Uso: npx tsx scripts/purge-orphan-images.ts [--apply] [--tenant <uuid>] [--limit <n>]
 */
import { config } from 'dotenv'
import { createClient } from '@supabase/supabase-js'
import { purgeOrphanImages } from '../lib/jobs/purge-orphan-images'

config({ path: process.env.DOTENV_CONFIG_PATH ?? '.env.test', quiet: true })

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}

async function main() {
  const url = process.env.SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) {
    console.error('Faltan SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY')
    process.exit(1)
  }
  const tenantId = arg('--tenant') ?? null
  if (tenantId && !/^[0-9a-f-]{36}$/i.test(tenantId)) {
    console.error('--tenant debe ser un uuid')
    process.exit(1)
  }
  const limit = Number(arg('--limit') ?? 1000)
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  const res = await purgeOrphanImages(client, { dryRun: !process.argv.includes('--apply'), tenantId, limit })
  for (const name of res.candidates) console.log(name)
  console.log(
    res.dryRun
      ? `${res.candidates.length} candidatas (dry run; usa --apply para borrarlas)`
      : `${res.removed.length} de ${res.candidates.length} borradas`,
  )
}

main().catch((err) => {
  console.error((err as Error).message)
  process.exit(1)
})
