import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { test, expect, type Page } from '@playwright/test'
import { credentials, storageStatePath } from './admin-helpers'
import { demoTenantId, serviceClient, sql } from './db'
import { makeTestJpeg } from './platform-helpers'
import { withTestIp } from './test-ip'

// Configuración → portadas, cuentas, vendedores y usuarios (cliente demo). Cada prueba crea sus filas con
// valores únicos de esta corrida y `afterAll` borra SOLO esas (por id): cuentas, vendedores, portadas (y su
// imagen), membresías y usuarios de Auth creados aquí. La invitación manda como máximo UN correo por corrida
// (el remitente de Supabase tiene un límite muy bajo); si Supabase responde con límite, se comprueba el
// mensaje "No se pudo enviar…" y que no quedó membresía (la rama que corrió se anota en el reporte).
// Capturas 1280x800 solo con SHOTS=1.
const authAdmin = serviceClient()
const SHOTS = process.env.SHOTS === '1'
const SHOTS_DIR = path.join(__dirname, '..', '.superpowers', 'sdd', '2026-10-15-plan-3-panel')
const RUN = randomUUID().slice(0, 8)

test.describe.configure({ mode: 'serial' })
test.use({ storageState: storageStatePath('admin'), ...withTestIp('admin-settings-lists') })

let tenantId = ''
let jpeg: Buffer
const created = { accounts: [] as string[], sellers: [] as string[], covers: [] as string[], users: [] as string[] }

test.beforeAll(async ({ browser }) => {
  tenantId = await demoTenantId()
  jpeg = await makeTestJpeg(browser)
})

test.afterAll(async () => {
  if (created.accounts.length) await sql`delete from payment_accounts where tenant_id = ${tenantId} and id = any(${created.accounts})`
  if (created.sellers.length) {
    await sql`delete from members where tenant_id = ${tenantId} and seller_id = any(${created.sellers})`
    await sql`delete from sellers where tenant_id = ${tenantId} and id = any(${created.sellers})`
  }
  if (created.covers.length) {
    const rows = await sql`delete from covers where tenant_id = ${tenantId} and id = any(${created.covers}) returning image_url`
    const paths = rows.flatMap((r) => {
      const m = /\/public-assets\/(.+)$/.exec(String(r.image_url))
      return m ? [m[1]] : []
    })
    if (paths.length) await authAdmin.storage.from('public-assets').remove(paths)
  }
  for (const id of created.users) {
    await sql`delete from members where user_id = ${id}`
    const { error } = await authAdmin.auth.admin.deleteUser(id)
    if (error) console.warn('[admin-settings-lists] no se pudo borrar el usuario de prueba', error.code ?? error.status)
  }
})

/** Espera el toast de éxito (puede haber otros visibles). */
const toast = (page: Page, text: string | RegExp) => expect(page.getByText(text).first()).toBeVisible({ timeout: 20_000 })

test('cuentas: tipo con campos propios, se ve en /pagos y se borra', async ({ page }) => {
  const bank = `Banco E2E ${RUN}`
  const clabe = `0121800${String(Date.now()).slice(-11)}`
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/admin/configuracion/cuentas')
  await expect(page.getByRole('link', { name: 'Cuentas' })).toHaveAttribute('aria-current', 'page')

  await page.getByRole('button', { name: 'Agregar cuenta' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: 'Agregar cuenta' })).toBeVisible()
  // Campos por tipo: tarjeta → número; transferencia → CLABE y cuenta.
  await dialog.getByLabel('Tipo').selectOption({ label: 'Tarjeta' })
  await expect(dialog.getByLabel('Número de tarjeta *')).toBeVisible()
  await expect(dialog.getByLabel('CLABE')).toHaveCount(0)
  await dialog.getByLabel('Tipo').selectOption({ label: 'Transferencia' })
  await expect(dialog.getByLabel('Número de tarjeta *')).toHaveCount(0)
  await dialog.getByLabel('Banco').fill(bank)
  await dialog.getByLabel('Titular').fill('PRUEBA E2E')
  await dialog.getByLabel('CLABE *').fill('123')
  await dialog.getByRole('button', { name: 'Guardar' }).click()
  await expect(dialog.getByText('CLABE: escribe los 18 dígitos.')).toBeVisible()
  await dialog.getByLabel('CLABE *').fill(clabe)
  await dialog.getByLabel('Número de cuenta').fill('0011223344')
  await dialog.getByLabel('Nota').fill('Solo pruebas')
  await dialog.getByRole('button', { name: 'Guardar' }).click()
  await toast(page, 'Cuenta agregada')
  await expect(dialog).toHaveCount(0)

  const [row] = await sql`select id, type, clabe, number, active from payment_accounts where tenant_id = ${tenantId} and bank = ${bank}`
  expect(row).toMatchObject({ type: 'transfer', clabe, number: null, active: true })
  created.accounts.push(row.id)
  const item = page.getByTestId(`account-${row.id}`)
  await expect(item).toContainText(bank)
  await expect(item).toContainText(clabe)
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS_DIR, 'task-11-cuentas.png') })

  await page.goto('/pagos')
  await expect(page.getByText(bank)).toBeVisible()
  await expect(page.getByText(clabe)).toBeVisible()

  await page.goto('/admin/configuracion/cuentas')
  await page.getByRole('button', { name: `Borrar Transferencia ${bank}` }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Borrar' }).click()
  await toast(page, 'Cuenta borrada')
  await expect(page.getByTestId(`account-${row.id}`)).toHaveCount(0)
  expect(await sql`select 1 from payment_accounts where id = ${row.id}`).toHaveLength(0)

  await page.goto('/pagos')
  await expect(page.getByRole('heading', { name: 'Tarjeta' })).toBeVisible()
  await expect(page.getByText(bank)).toHaveCount(0)
})

test('vendedores: agregar, reordenar, quitar de rotación; no se borra uno con usuario', async ({ page }) => {
  const name = `Vendedor E2E ${RUN}`
  const phone = `8997${String(Date.now()).slice(-6)}`
  await page.goto('/admin/configuracion/vendedores')
  await page.getByRole('button', { name: 'Agregar vendedor' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Nombre').fill(name)
  await dialog.getByLabel('Teléfono').fill('12345')
  await dialog.getByRole('button', { name: 'Guardar' }).click()
  await expect(dialog.getByText('Teléfono: escribe 10 dígitos.')).toBeVisible()
  await dialog.getByLabel('Teléfono').fill(`+52 ${phone}`)
  await expect(dialog.getByLabel('En rotación')).toBeChecked()
  await dialog.getByRole('button', { name: 'Guardar' }).click()
  await toast(page, 'Vendedor agregado')

  const [row] = await sql`select id, phone, in_rotation from sellers where tenant_id = ${tenantId} and name = ${name}`
  expect(row).toMatchObject({ phone, in_rotation: true })
  created.sellers.push(row.id)
  const item = page.getByTestId(`seller-${row.id}`)
  await expect(item).toContainText(name)
  // Un solo vendedor en turno (rotación general).
  await expect(page.getByText('En turno ahora')).toHaveCount(1)

  // Orden: subir y volver a bajar (se manda la lista completa; el orden original se restaura).
  const order = async () => (await sql`select id from sellers where tenant_id = ${tenantId} order by sort_order, id`).map((r) => r.id)
  const before = await order()
  expect(before.at(-1)).toBe(row.id)
  await item.getByRole('button', { name: `Subir ${name}` }).click()
  await expect.poll(async () => (await order()).at(-2)).toBe(row.id)
  await page.getByTestId(`seller-${row.id}`).getByRole('button', { name: `Bajar ${name}` }).click()
  await expect.poll(order).toEqual(before)

  await page.getByTestId(`seller-${row.id}`).getByLabel('En rotación').click()
  await toast(page, 'Vendedor fuera de rotación')
  await expect.poll(async () => (await sql`select in_rotation from sellers where id = ${row.id}`)[0].in_rotation).toBe(false)

  // "Vendedor 1" tiene ligado al usuario vendedor de E2E: no se borra (y no se toca su membresía).
  const [v1] = await sql`select id from sellers where tenant_id = ${tenantId} and name = 'Vendedor 1' order by sort_order limit 1`
  await page.getByTestId(`seller-${v1.id}`).getByRole('button', { name: 'Borrar Vendedor 1' }).click()
  const confirm = page.getByRole('dialog')
  await confirm.getByRole('button', { name: 'Borrar' }).click()
  await expect(confirm.getByRole('alert')).toHaveText('Este vendedor tiene un usuario del panel; quítale el acceso primero.')
  await confirm.getByRole('button', { name: 'Cancelar' }).click()
  expect(await sql`select 1 from sellers where id = ${v1.id}`).toHaveLength(1)

  await page.getByTestId(`seller-${row.id}`).getByRole('button', { name: `Borrar ${name}` }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Borrar' }).click()
  await toast(page, 'Vendedor borrado')
  expect(await sql`select 1 from sellers where id = ${row.id}`).toHaveLength(0)
})

test('portadas: subir con rifa enlazada y borrar (con su imagen)', async ({ page }) => {
  const [raffle] = await sql`select id from raffles where tenant_id = ${tenantId} and code = 'D001'`
  const before = new Set((await sql`select id from covers where tenant_id = ${tenantId}`).map((r) => r.id as string))
  await page.goto('/admin/configuracion/portadas')
  await page.getByLabel('Rifa enlazada', { exact: true }).selectOption(raffle.id)
  await page.getByLabel('Archivo de la portada').setInputFiles({ name: 'portada.jpg', mimeType: 'image/jpeg', buffer: jpeg })
  await toast(page, 'Portada agregada')

  // Solo portadas nuevas de D001 subidas al bucket (`/cover/<uuid>.jpg`): otras specs pueden crear portadas a la vez.
  const rows = (
    await sql`select id, image_url, raffle_id from covers
              where tenant_id = ${tenantId} and raffle_id = ${raffle.id} and image_url like ${`%/public-assets/${tenantId}/cover/%`}`
  ).filter((r) => !before.has(r.id))
  expect(rows).toHaveLength(1)
  const cover = rows[0]
  created.covers.push(cover.id)
  expect(cover.raffle_id).toBe(raffle.id)
  expect(cover.image_url).toMatch(new RegExp(`/public-assets/${tenantId}/cover/[0-9a-f-]{36}\\.jpg$`))
  const item = page.getByTestId(`cover-${cover.id}`)
  await expect(item.locator('select')).toHaveValue(raffle.id)

  // Quitar el enlace.
  await item.locator('select').selectOption('')
  await toast(page, 'Portada sin enlace')
  await expect.poll(async () => (await sql`select raffle_id from covers where id = ${cover.id}`)[0].raffle_id).toBeNull()

  await item.getByRole('button', { name: /^Borrar portada/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Borrar' }).click()
  await toast(page, 'Portada borrada')
  expect(await sql`select 1 from covers where id = ${cover.id}`).toHaveLength(0)
  const file = String(cover.image_url).split('/').pop()!
  const { data: objects } = await authAdmin.storage.from('public-assets').list(`${tenantId}/cover`, { search: file })
  expect((objects ?? []).filter((o) => o.name === file)).toHaveLength(0)
})

test('usuarios: invitar vendedor → "Invitación enviada" → quitar acceso; cuenta existente solo recibe acceso', async ({ page }) => {
  test.setTimeout(120_000)
  const self = credentials('admin').email
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/admin/configuracion/usuarios')
  const selfRow = page.getByRole('row').filter({ hasText: self })
  await expect(selfRow).toContainText('(tú)')
  await expect(selfRow.getByRole('button', { name: /Quitar acceso/ })).toHaveCount(0)

  // 1) Correo que ya existe en Auth (creado aquí con service role, sin correo): solo se da acceso.
  const existing = `existente+${randomUUID()}@demo.test`
  const { data: ex, error: exErr } = await authAdmin.auth.admin.createUser({ email: existing, email_confirm: true })
  expect(exErr).toBeNull()
  created.users.push(ex.user!.id)
  await page.getByLabel('Correo').fill(existing)
  await page.getByLabel('Rol').selectOption({ label: 'Administrador' })
  await page.getByRole('button', { name: 'Invitar' }).click()
  // Mensaje neutro (no revela que la cuenta ya existía).
  await toast(page, `Listo: ${existing} tiene acceso. Si aún no tiene contraseña, recibirá un correo para definirla.`)
  const exRow = page.getByRole('row').filter({ hasText: existing })
  await expect(exRow).toContainText('Administrador')
  await expect(exRow).toContainText('Activo')
  await exRow.getByRole('button', { name: `Quitar acceso a ${existing}` }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Quitar acceso' }).click()
  await toast(page, 'Acceso quitado')
  await expect(page.getByRole('row').filter({ hasText: existing })).toHaveCount(0)
  expect(await sql`select 1 from members where user_id = ${ex.user!.id}`).toHaveLength(0)
  expect(await sql`select 1 from auth.users where id = ${ex.user!.id}`).toHaveLength(1)

  // 2) Invitación real (un solo correo por corrida) como vendedor de "Vendedor 2".
  const email = `invitado+${randomUUID()}@demo.test`
  await page.getByLabel('Correo').fill(email)
  await page.getByLabel('Rol').selectOption({ label: 'Vendedor' })
  await page.getByRole('button', { name: 'Invitar' }).click()
  await expect(page.getByText('Revisa los campos marcados.')).toBeVisible()
  await expect(page.getByText('Elige el vendedor.')).toBeVisible()
  await page.getByLabel('Vendedor', { exact: true }).selectOption({ label: 'Vendedor 2' })
  await page.getByRole('button', { name: 'Invitar' }).click()

  const sent = page.getByText(`Listo: ${email} tiene acceso. Si aún no tiene contraseña, recibirá un correo para definirla.`).first()
  const limited = page.getByRole('alert').filter({ hasText: 'No se pudo enviar la invitación; intenta más tarde.' })
  const rejected = page.getByText('Correo no válido.')
  await expect(sent.or(limited).or(rejected)).toBeVisible({ timeout: 30_000 })
  const branch = (await sent.isVisible()) ? 'sent' : (await limited.isVisible()) ? 'rate-limited' : 'address-rejected'
  test.info().annotations.push({ type: 'invite-branch', description: branch })
  console.log(`[admin-settings-lists] invitación: rama ${branch}`)

  let [authUser] = await sql`select id from auth.users where lower(email) = ${email}`
  if (authUser) created.users.push(authUser.id)
  if (branch !== 'sent') {
    // Sin envío (límite de Supabase o dominio .test rechazado por su remitente): sin membresía.
    expect(await sql`select 1 from members m join auth.users u on u.id = m.user_id where lower(u.email) = ${email}`).toHaveLength(0)
    await expect(page.getByRole('row').filter({ hasText: email })).toHaveCount(0)
    // Invitación pendiente creada sin correo (generateLink no envía nada) y su membresía por SQL (preparación):
    // así se prueban el estado "Invitación enviada", "Reenviar invitación" y quitar acceso sin depender del correo.
    if (!authUser) {
      const { data: link, error } = await authAdmin.auth.admin.generateLink({ type: 'invite', email })
      expect(error).toBeNull()
      authUser = { id: link.user!.id } as typeof authUser
      created.users.push(authUser.id)
    }
    const [v2] = await sql`select id from sellers where tenant_id = ${tenantId} and name = 'Vendedor 2' order by sort_order limit 1`
    await sql`insert into members (user_id, tenant_id, role, seller_id) values (${authUser.id}, ${tenantId}, 'seller', ${v2.id})`
    await page.reload()
  }

  expect(authUser).toBeTruthy()
  const membership = async () =>
    (await sql`select m.id, m.role, s.name as seller from members m join sellers s on s.id = m.seller_id
               where m.user_id = ${authUser.id} and m.tenant_id = ${tenantId}`)[0]
  await expect.poll(membership, { timeout: 20_000 }).toBeTruthy()
  const m = (await membership())!
  expect(m).toMatchObject({ role: 'seller', seller: 'Vendedor 2' })
  const row = page.getByRole('row').filter({ hasText: email })
  await expect(row).toContainText('Vendedor')
  await expect(row).toContainText('Vendedor 2')
  await expect(row).toContainText('Invitación enviada')
  const resendBtn = row.getByRole('button', { name: `Reenviar invitación a ${email}` })
  await expect(resendBtn).toBeVisible()
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS_DIR, 'task-11-usuarios.png') })
  if (branch !== 'sent') {
    // Un correo como máximo por corrida: solo se reenvía cuando el primer envío no salió. El remitente sigue
    // limitado o rechaza .test → mensaje de error y la membresía sigue igual.
    await resendBtn.click()
    const resent = page.getByText(`Invitación reenviada a ${email}.`)
    const failed = page.getByText(/No se pudo enviar la invitación; intenta más tarde\.|Correo no válido\./)
    await expect(resent.or(failed).first()).toBeVisible({ timeout: 30_000 })
    expect(await sql`select 1 from members where id = ${m.id}`).toHaveLength(1)
  }

  await row.getByRole('button', { name: `Quitar acceso a ${email}` }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Quitar acceso' }).click()
  await toast(page, 'Acceso quitado')
  await expect(page.getByRole('row').filter({ hasText: email })).toHaveCount(0)
  expect(await sql`select 1 from members where id = ${m.id}`).toHaveLength(0)
  // El usuario de Auth no se borra al quitar el acceso (lo borra la limpieza de la prueba).
  expect(await sql`select 1 from auth.users where id = ${authUser.id}`).toHaveLength(1)
})
