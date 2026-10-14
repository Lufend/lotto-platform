/**
 * Aplica supabase/seed.sql contra SUPABASE_DB_URL (leído de .env.test; nunca se imprime).
 * Uso: npm run db:seed
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { config } from 'dotenv'
import postgres from 'postgres'

config({ path: process.env.DOTENV_CONFIG_PATH ?? '.env.test', quiet: true })

const url = process.env.SUPABASE_DB_URL
if (!url) {
  console.error('Falta SUPABASE_DB_URL (.env.test)')
  process.exit(1)
}

const sql = postgres(url, { max: 1, onnotice: () => {} })
const file = path.resolve(__dirname, '../supabase/seed.sql')

async function main() {
  await sql.unsafe(readFileSync(file, 'utf8'))
  const [row] = await sql`
    select t.name, t.brand_color,
      (select count(*) from tenant_domains d where d.tenant_id = t.id)::int as domains,
      (select count(*) from raffles r where r.tenant_id = t.id)::int as raffles,
      (select count(*) from raffle_price_packages p where p.tenant_id = t.id)::int as packages,
      (select count(*) from sellers s where s.tenant_id = t.id)::int as sellers,
      (select count(*) from payment_accounts a where a.tenant_id = t.id)::int as accounts
    from tenants t where t.slug = 'demo'`
  console.log('Seed aplicado:', row)
}

main()
  .catch((e: unknown) => {
    console.error('Error aplicando seed:', e instanceof Error ? e.message : e)
    process.exitCode = 1
  })
  .finally(() => sql.end())
