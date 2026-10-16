import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import postgres from 'postgres'
import { clearProxyCache, credentials, storageStatePath } from './admin-helpers'
import { lockResource, unlockResource } from './phone-lock'

// Ganadores y ruleta en el sitio público (rifa demo D001). Crea un boleto pagado con un teléfono
// exclusivo, registra el ganador con la RPC del panel (como el admin e2e) e inserta giros propios.
// El ganador de D001 se serializa con admin-roulette.spec (candado 'D001-winner') y la sección
// Opciones con admin-settings.spec (candado 'demo-options'). afterAll restaura exactamente el
// ganador de D001 y borra solo lo de esta corrida (giros y auditoría por id); `roulette_public` se toma
// tras el candado y se restaura solo esa clave: por el panel y, si quedó distinta, con SQL (jsonb_set / quitar clave).
const PHONE = '8990004242'
const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1 })
const SHOTS = process.env.SHOTS === '1'
const SHOTS_DIR = path.join(__dirname, '..', '.superpowers', 'sdd', '2026-10-16-plan-4-ruleta-ganadores-superadmin')
test.describe.configure({ mode: 'serial' })

let tenantId = ''
let adminUserId = ''
let raffle: { id: string; title: string; start_from: number; total_tickets: number; digits: number }
let saved: { winner_ticket: string | null; winner_name: string | null; winner_image: string | null } | null = null
let paidNumber = 0
let masked = ''
const drawIds: string[] = []
const auditIds: string[] = []
let locked = false

const pad = (n: number) => String(n).padStart(raffle.digits, '0')

async function cleanup() {
  if (drawIds.length) await sql`delete from roulette_draws where tenant_id = ${tenantId} and id = any(${drawIds})`
  if (auditIds.length) await sql`delete from audit_log where tenant_id = ${tenantId} and id = any(${auditIds})`
  const contacts = await sql`select id from contacts where tenant_id = ${tenantId} and phone = ${PHONE}`
  const ids = contacts.map((c) => c.id as string)
  if (ids.length) {
    await sql`delete from roulette_draws where tenant_id = ${tenantId} and contact_id = any(${ids})`
    await sql`delete from tickets where tenant_id = ${tenantId} and contact_id = any(${ids})`
    await sql`delete from reservations where tenant_id = ${tenantId} and contact_id = any(${ids})`
    await sql`delete from contacts where tenant_id = ${tenantId} and id = any(${ids})`
  }
}

/**
 * Ejecuta la RPC del panel como el admin e2e (rol authenticated + claims), con commit. Anota los ids de
 * auditoría que esa misma transacción escribió (mismo `now()` de la transacción) para borrarlos por id.
 */
async function asAdmin<T>(fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return (await sql.begin(async (tx) => {
    await tx.unsafe('set local role authenticated')
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: adminUserId, role: 'authenticated' })}, true)`
    const out = await fn(tx)
    await tx.unsafe('reset role')
    const rows = await tx`
      select id from audit_log
      where tenant_id = ${tenantId} and entity = 'raffle' and entity_id = ${raffle.id} and user_id = ${adminUserId}
        and action in ('set_winner', 'clear_winner') and created_at = now()`
    auditIds.push(...rows.map((r) => r.id as string))
    return out
  })) as T
}

async function insertDraw(number: number): Promise<void> {
  const [d] = await sql`
    insert into roulette_draws (tenant_id, raffle_id, number, sign, holder_masked, created_by)
    values (${tenantId}, ${raffle.id}, ${number}, 0, ${masked}, ${adminUserId}) returning id`
  drawIds.push(d.id as string)
}

test.beforeAll(async () => {
  test.setTimeout(240_000)
  await lockResource('D001-winner', 200_000)
  locked = true
  const [t] = await sql`select id from tenants where slug = 'demo'`
  tenantId = t.id
  const [r] = await sql`
    select id, title, start_from, total_tickets, digits, is_sign, winner_ticket, winner_name, winner_image
    from raffles where tenant_id = ${tenantId} and code = 'D001'`
  raffle = { id: r.id, title: r.title, start_from: r.start_from, total_tickets: r.total_tickets, digits: r.digits }
  expect(r.is_sign, 'D001 no es por signo').toBe(false)
  saved = { winner_ticket: r.winner_ticket, winner_name: r.winner_name, winner_image: r.winner_image }
  const [u] = await sql`select id from auth.users where email = ${credentials('admin').email}`
  expect(u, 'usuario admin e2e (npm run e2e:users)').toBeTruthy()
  adminUserId = u.id as string
  await cleanup()

  const [free] = await sql`
    select n from generate_series(${raffle.start_from}::int, ${raffle.start_from + raffle.total_tickets - 1}::int) n
    where not exists (select 1 from tickets t where t.raffle_id = ${raffle.id} and t.sign = 0 and t.number = n)
    order by random() limit 1`
  paidNumber = free.n as number
  const [contact] = await sql`
    insert into contacts (tenant_id, phone, name, last_name, state)
    values (${tenantId}, ${PHONE}, 'JUANITO', 'PEREZGOMEZ', 'JALISCO') returning id`
  const [res] = await sql`
    insert into reservations (tenant_id, raffle_id, contact_id, idempotency_key)
    values (${tenantId}, ${raffle.id}, ${contact.id}, gen_random_uuid()) returning id`
  await sql`
    insert into tickets (raffle_id, sign, number, tenant_id, reservation_id, contact_id, status, paid_at)
    values (${raffle.id}, 0, ${paidNumber}, ${tenantId}, ${res.id}, ${contact.id}, 'paid', now())`
  const [m] = await sql`select btrim(mask_name('JUANITO') || ' ' || mask_name('PEREZGOMEZ')) as v`
  masked = m.v
})

test.afterAll(async () => {
  try {
    if (saved && raffle) {
      await sql`
        update raffles set winner_ticket = ${saved.winner_ticket}, winner_name = ${saved.winner_name},
          winner_image = ${saved.winner_image}
        where id = ${raffle.id}`
    }
    if (tenantId) await cleanup()
  } finally {
    if (locked) unlockResource('D001-winner')
    await sql.end()
  }
})

test('ganador registrado por RPC: inicio (GANADORES) y lista lo muestran enmascarado', async ({ page }) => {
  const out = await asAdmin(
    (tx) => tx`select admin_set_winner(${raffle.id}, ${paidNumber}, 0, 'lottery', null) as r`,
  )
  expect(out[0].r).toMatchObject({ sold: true, winner_ticket: pad(paidNumber), winner_name: masked })
  expect(masked).not.toContain('JUANITO')

  await page.goto('/')
  const winners = page.getByRole('region', { name: 'GANADORES' })
  await expect(winners).toBeVisible()
  const card = winners.getByRole('listitem', { name: `Ganador de ${raffle.title}` })
  await expect(card.getByText(pad(paidNumber), { exact: true })).toBeVisible()
  await expect(card.getByText(masked, { exact: true })).toBeVisible()
  await expect(winners).not.toContainText('JUANITO')
  await expect(winners).not.toContainText('PEREZGOMEZ')
  if (SHOTS) {
    await winners.scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(SHOTS_DIR, 'task-3-ganadores-inicio.png') })
  }

  await page.goto('/D001-lista')
  const banner = page.getByRole('status', { name: 'Ganador de la rifa' })
  await expect(banner).toHaveText(`GANADOR: ${pad(paidNumber)} — ${masked}`)
  // Arriba del título.
  const bannerBox = await banner.boundingBox()
  const titleBox = await page.getByRole('heading', { level: 1 }).first().boundingBox()
  expect(bannerBox!.y).toBeLessThan(titleBox!.y)
  await expect(page.locator('main')).not.toContainText('JUANITO')
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS_DIR, 'task-3-ganador-lista.png') })

  // Sin ganador: ni banner ni tarjeta de D001.
  await asAdmin((tx) => tx`select admin_clear_winner(${raffle.id})`)
  await page.goto('/D001-lista')
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
  await expect(page.getByRole('status', { name: 'Ganador de la rifa' })).toHaveCount(0)
})

test.describe('ruleta pública', () => {
  test.use({ storageState: storageStatePath('admin') })

  /** `/ruleta` no pública: el proxy responde 404 real con la página no encontrada del cliente. */
  async function expectNotFound(page: Page) {
    const res = await page.goto('/ruleta')
    expect(res?.status()).toBe(404)
    await expect(page.getByText('Página no encontrada')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'RULETA', level: 1 })).toHaveCount(0)
  }

  /** Marca/desmarca "Ruleta pública" en Opciones y guarda (espera la Server Action). */
  async function setRoulettePublic(page: Page, value: boolean) {
    await page.goto('/admin/configuracion')
    const box = page.getByLabel('Ruleta pública')
    await expect(box).toBeVisible()
    if ((await box.isChecked()) === value) {
      await clearProxyCache()
      return
    }
    await box.setChecked(value)
    const done = page.waitForResponse(
      (r) => r.request().method() === 'POST' && r.request().headers()['next-action'] !== undefined,
      { timeout: 20_000 },
    )
    await page.getByRole('button', { name: 'Guardar' }).click()
    expect((await done).ok()).toBe(true)
    await expect(page.getByText('Cambios guardados').first()).toBeVisible({ timeout: 20_000 })
    await clearProxyCache() // el proxy decide el 404 de /ruleta con las opciones en caché
    const [row] = await sql`select settings->'roulette_public' as v from tenants where id = ${tenantId}`
    expect(row.v).toBe(value)
  }

  test('desactivada → 404; activada (panel) → muestra el último giro y los nuevos sin recargar; se restaura', async ({ page }) => {
    test.setTimeout(240_000)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await lockResource('demo-options', 200_000)
    // Instantánea tras el candado y solo de la clave que esta prueba cambia (null = la clave no existía).
    const [snap] = await sql`select settings ? 'roulette_public' as has, settings->'roulette_public' as v from tenants where id = ${tenantId}`
    const originalKey: { has: boolean; v: unknown } = { has: snap.has === true, v: snap.v }
    const original = originalKey.v === true
    try {
      await setRoulettePublic(page, false)
      await expectNotFound(page)
      const api = await page.request.get(`/api/raffles/${raffle.id}/roulette`)
      expect(api.status()).toBe(404)
      await page.goto('/')
      await expect(page.getByRole('link', { name: 'VER RULETA' })).toHaveCount(0)

      await insertDraw(paidNumber)
      await setRoulettePublic(page, true)
      const apiOn = await page.request.get(`/api/raffles/${raffle.id}/roulette`)
      expect(apiOn.status()).toBe(200)
      const body = (await apiOn.json()) as { draws: Record<string, unknown>[] }
      expect(body.draws[0]).toMatchObject({ number: paidNumber, sign: 0, holder_masked: masked })
      expect(JSON.stringify(body)).not.toMatch(/JUANITO|PEREZGOMEZ|8990004242/)

      await page.goto('/')
      await expect(page.getByRole('link', { name: 'VER RULETA' })).toHaveAttribute('href', '/ruleta')
      await page.goto('/ruleta?rifa=D001')
      await expect(page.getByRole('heading', { name: 'RULETA', level: 1 })).toBeVisible()
      const last = page.getByRole('region', { name: 'Último giro' })
      await expect(last.getByText(pad(paidNumber), { exact: true })).toBeVisible()
      await expect(last.getByText(masked, { exact: true })).toBeVisible()
      // El público no puede girar.
      await expect(page.getByRole('button', { name: /GIRAR/i })).toHaveCount(0)
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS_DIR, 'task-3-ruleta.png') })

      // Un giro nuevo llega por sondeo (cada 5 s) sin recargar; el anterior pasa a "Giros anteriores".
      const other = paidNumber === raffle.start_from ? paidNumber + 1 : paidNumber - 1
      await insertDraw(other)
      await expect(last.getByText(pad(other), { exact: true })).toBeVisible({ timeout: 15_000 })
      await expect(page.getByRole('region', { name: 'Giros anteriores' }).getByText(pad(paidNumber), { exact: true })).toBeVisible()
    } finally {
      try {
        try {
          await setRoulettePublic(page, original)
        } catch (err) {
          console.warn('[public-winners] restauración por panel falló; se usa SQL', (err as Error).message)
        }
        // Solo la clave `roulette_public`: si quedó distinta de la instantánea, se fija (o se quita si no existía).
        const [cur] = await sql`select settings ? 'roulette_public' as has, settings->'roulette_public' as v from tenants where id = ${tenantId}`
        const same = cur.has === originalKey.has && JSON.stringify(cur.v) === JSON.stringify(originalKey.v)
        if (!same) {
          if (originalKey.has) {
            await sql`
              update tenants set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{roulette_public}', ${sql.json(originalKey.v as never)})
              where id = ${tenantId}`
          } else {
            await sql`update tenants set settings = settings - 'roulette_public' where id = ${tenantId}`
          }
        }
      } finally {
        unlockResource('demo-options')
      }
    }
    if (!original) await expectNotFound(page)
  })
})
