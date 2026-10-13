# Plan 1 — Fundación, base de datos y lógica de dominio

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dejar funcionando el proyecto Next.js multi-cliente con el esquema completo de Supabase (tablas, RLS, RPCs públicas, job de liberación), la lógica de dominio pura probada, y un sitio demo que resuelve el cliente por dominio y aplica su tema.

**Architecture:** Next.js App Router en un solo despliegue; el cliente se resuelve por `Host`. Supabase Postgres guarda solo boletos no disponibles con PK `(raffle_id, sign, number)`; toda escritura pública pasa por RPCs `security definer` invocadas desde route handlers con service role. La lógica de negocio vive en `lib/domain` (TS puro) con gemelas SQL verificadas por pruebas de paridad.

**Tech Stack:** Next.js (última estable) + React + TypeScript strict, Supabase (Postgres 15+, pg_cron, Realtime), Zod, Vitest, cliente `postgres` (porsager) para pruebas de BD, Playwright, npm.

**Spec:** [`docs/superpowers/specs/2026-10-13-plataforma-rifas-design.md`](../specs/2026-10-13-plataforma-rifas-design.md)

**Planes siguientes (uno por fase, se escriben al terminar el anterior):**
Plan 2 sitio público · Plan 3 panel · Plan 4 ruleta/ganadores/superadmin · Plan 5 endurecimiento y despliegue.

**Desviación del spec (por entorno):** no hay Docker en la máquina, así que no se usa Supabase local ni pgTAP. Las pruebas de BD corren con Vitest + `postgres` contra un proyecto Supabase **staging** en la nube (`SUPABASE_DB_URL`). Las migraciones se aplican con `npx supabase db push --db-url "$SUPABASE_DB_URL"`. Cada prueba crea su propio tenant con datos aleatorios y lo borra al final, para no chocar con otras.

## Global Constraints

- Node ≥ 20 (máquina: v26). Gestor: **npm**. TypeScript `strict: true`.
- Todo texto visible al usuario en **español de México**.
- Moneda por defecto `MXN`; lada por defecto `52`; teléfonos de **10 dígitos**.
- Todas las tablas de negocio: `tenant_id uuid not null references tenants(id) on delete cascade`, `created_at`, `updated_at timestamptz default now()`.
- El rol `anon` y `authenticated` no tienen `insert/update/delete` en tablas; las RPCs públicas se conceden **solo** a `service_role`.
- Funciones `security definer` siempre con `set search_path = public, pg_temp`.
- `SUPABASE_SERVICE_ROLE_KEY` nunca en código cliente (`NEXT_PUBLIC_*` solo URL y anon key).
- Límites del spec: `max_per_reservation` default 500; `random_available` máx 1000; `lookup_tickets` máx 500 por página; oportunidades en mensaje solo si ≤ 400 boletos; comprobante ≤ 10 MB.
- Rate limits (ventana 1 min salvo indicado): reservar 10/IP y 5/teléfono; lookups 30/IP; comprobante 5 por teléfono / 10 min.

## Review Focus

1. **Modo `mixed` en el número más alto** — la función original devuelve `NaN` (p. ej. boleto 60000, offsets [60000], 5 dígitos). Esperado: nunca `NaN`; ese offset se omite → `[]`. Prueba en Task 3.
2. **Teléfonos con formato humano** (`"+52 899 757 0034"`, `"899-757-0034"`, `"521 8997570034"`) — esperado: se normalizan a los últimos 10 dígitos; menos de 10 dígitos → `null`. Prueba en Task 4.
3. **Códigos de rifa con guion o mayúsculas** (`/rifa-1-lista`, `/s245-LISTA`) — esperado: se separa por el **último** guion y el código se compara sin distinguir mayúsculas. Prueba en Task 5.
4. **Rifas que empiezan en 0 y números fuera de rango** (`start_from=0`, boleto 0; boleto `total+start_from`) — esperado: 0 es válido y aparece en el bit 0; fuera de rango → `invalid_input`. Pruebas en Tasks 11 y 12.
5. **Nombres cortos o con acentos/ñ** (`"JO"`, `"ÑOÑO"`, `"José"`) — esperado: folio de 4 letras rellenado con `X` y sin acentos (`JOXX…`, `ÑOÑO…`, `JOSE…`); enmascarado `"JO***"`. Pruebas en Tasks 12 y 13.

---

## Estructura de archivos de este plan

```
lotto-platform/
├─ package.json, tsconfig.json, vitest.config.ts, .env.example
├─ lib/
│  ├─ env.ts                         validación de variables (Zod)
│  ├─ domain/
│  │  ├─ pricing.ts                  priceFor, parseMoney
│  │  ├─ opportunities.ts            extraNumbers, formatNumber
│  │  ├─ rotation.ts                 pickSeller
│  │  ├─ phone.ts                    normalizePhone, formatPhone, whatsappCode, waLink
│  │  ├─ slugs.ts                    slugCandidates
│  │  ├─ templates.ts                buildReservedBlock, renderTemplate
│  │  ├─ bitmap.ts                   encodeBitmap, decodeBitmap, isTaken
│  │  └─ __tests__/*.test.ts
│  ├─ tenant-settings.ts             tenantSettingsSchema, parseSettings
│  ├─ theme.ts                       themeVars
│  ├─ tenant.ts                      normalizeHost, hostToLookup, getTenant
│  └─ supabase/{server.ts,browser.ts,service.ts}
├─ middleware.ts | proxy.ts          (según versión de Next instalada)
├─ app/(public)/layout.tsx, app/(public)/page.tsx, app/not-configured/page.tsx
├─ supabase/
│  ├─ migrations/0001_core.sql … 0006_jobs.sql
│  └─ seed.sql
├─ tests/db/helpers.ts, tests/db/*.test.ts
└─ e2e/smoke.spec.ts, playwright.config.ts
```

---

### Task 1: Proyecto base y validación de entorno

**Files:**
- Create: proyecto con `create-next-app`, `vitest.config.ts`, `.env.example`, `lib/env.ts`, `lib/__tests__/env.test.ts`

**Interfaces:**
- Produces: `serverEnv(): { SUPABASE_URL: string; SUPABASE_ANON_KEY: string; SUPABASE_SERVICE_ROLE_KEY: string; PLATFORM_DOMAIN: string }` (lanza `Error` con la lista de variables faltantes). Scripts npm: `test:unit`, `test:db`, `db:push`, `e2e`.

- [ ] **Step 1: Crear el proyecto**

Run: `cd ~/Desktop/lotto-platform && npx create-next-app@latest . --ts --app --eslint --tailwind --no-src-dir --import-alias "@/*" --use-npm` (aceptar escribir en carpeta existente; conserva `docs/`).
Luego: `npm i zod @supabase/supabase-js @supabase/ssr && npm i -D vitest postgres dotenv @playwright/test`.

- [ ] **Step 2: Configurar Vitest con dos proyectos**

`vitest.config.ts`: proyecto `unit` (`lib/**/*.test.ts`, entorno node) y `db` (`tests/db/**/*.test.ts`, `testTimeout: 60000`, `setupFiles: ['dotenv/config']` con `DOTENV_CONFIG_PATH=.env.test`). Scripts: `"test:unit": "vitest run --project unit"`, `"test:db": "vitest run --project db"`, `"db:push": "supabase db push --db-url \"$SUPABASE_DB_URL\""` (vía `npx`), `"e2e": "playwright test"`. Agregar alias `@/` en Vitest.

- [ ] **Step 3: Escribir la prueba que falla**

```ts
// lib/__tests__/env.test.ts
import { serverEnv } from '@/lib/env'
test('lista las variables faltantes', () => {
  const saved = { ...process.env }
  delete process.env.SUPABASE_SERVICE_ROLE_KEY
  delete process.env.PLATFORM_DOMAIN
  expect(() => serverEnv()).toThrow(/SUPABASE_SERVICE_ROLE_KEY.*PLATFORM_DOMAIN|PLATFORM_DOMAIN.*SUPABASE_SERVICE_ROLE_KEY/)
  process.env = saved
})
test('devuelve valores cuando existen', () => {
  Object.assign(process.env, { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 's', PLATFORM_DOMAIN: 'panel.test' })
  expect(serverEnv().PLATFORM_DOMAIN).toBe('panel.test')
})
```

- [ ] **Step 4: Ejecutar** `npm run test:unit` → FAIL (módulo no existe).
- [ ] **Step 5: Implementar `serverEnv()` en `lib/env.ts`** con un `z.object` sobre `process.env` (`SUPABASE_URL` url, demás `min(1)`); el mensaje de error incluye los nombres faltantes. `.env.example` lista estas 4 + `SUPABASE_DB_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
- [ ] **Step 6: Ejecutar** `npm run test:unit` → PASS. `npm run build` → compila.
- [ ] **Step 7: Commit** `git add -A && git commit -m "chore: proyecto Next.js, vitest y validación de entorno"`

---

### Task 2: Precio por paquetes

**Files:** Create `lib/domain/pricing.ts`, `lib/domain/__tests__/pricing.test.ts`

**Interfaces:**
- Produces: `type PricePackage = { qty: number; total: number }`; `parseMoney(text: string | number | null | undefined): number | null`; `priceFor(packages: PricePackage[], qty: number): { qty: number; total: number; unitPrice: number }`; `S245_PACKAGES` no se exporta (solo en prueba).

- [ ] **Step 1: Prueba que falla**

```ts
const S245 = [[1,59],[2,118],[3,177],[4,236],[5,295],[6,354],[7,413],[8,472],[9,531],[10,590],[15,885],[20,1180],[25,1475],[30,1770],[40,2360],[50,2950],[100,5900]].map(([qty,total])=>({qty,total}))
test('S245', () => {
  expect(priceFor(S245, 1).total).toBe(59)
  expect(priceFor(S245, 17).total).toBe(1003)
  expect(priceFor(S245, 100).total).toBe(5900)
  expect(priceFor(S245, 37)).toEqual({ qty: 37, total: 2183, unitPrice: 59 })
})
test('aplica descuentos de mayor a menor', () => {
  const p = [{qty:1,total:50},{qty:3,total:120},{qty:10,total:350}]
  expect(priceFor(p, 14).total).toBe(520)
  expect(priceFor(p, 2).total).toBe(100)
})
test('sin paquete de 1 usa unitario del paquete más chico', () => {
  expect(priceFor([{qty:5,total:200}], 7).total).toBe(280)
})
test('qty repetida conserva el menor total', () => {
  expect(priceFor([{qty:1,total:60},{qty:1,total:50}], 2).total).toBe(100)
})
test('qty inválida', () => {
  expect(priceFor(S245, 0)).toEqual({ qty: 0, total: 0, unitPrice: 0 })
})
test('parseMoney', () => {
  expect(parseMoney('$1,180')).toBe(1180)
  expect(parseMoney('2 x $39.50')).toBe(39.5)
  expect(parseMoney('gratis')).toBeNull()
})
```

- [ ] **Step 2:** `npm run test:unit -- pricing` → FAIL.
- [ ] **Step 3: Implementar** según spec §5.1: normalizar (menor total por qty, descartar qty ≤ 0), orden descendente, greedy, resto con paquete de 1 o `total/qty` del más chico, `Number(total.toFixed(2))`, `unitPrice = Number((total/qty).toFixed(2))`. `parseMoney` toma el **último** grupo `[\d.,]+` y quita comas (igual al original).
- [ ] **Step 4:** `npm run test:unit -- pricing` → PASS.
- [ ] **Step 5: Commit** `feat(domain): precio por paquetes`

---

### Task 3: Oportunidades

**Files:** Create `lib/domain/opportunities.ts`, `lib/domain/__tests__/opportunities.test.ts`, copiar `docs/superpowers/plans/fixtures/opportunities.json` → `lib/domain/__tests__/fixtures/opportunities.json`

**Interfaces:**
- Produces: `type OpportunityType = 'direct' | 'inverse' | 'mixed'`; `extraNumbers(number: number, offsets: number[], type: OpportunityType, digits: number): number[]`; `formatNumber(n: number, digits: number): string` (rellena con ceros a la izquierda; nunca recorta).

- [ ] **Step 1: Prueba que falla**

```ts
import cases from './fixtures/opportunities.json'
test.each(cases)('$type $offsets #$number', ({ number, offsets, type, digits, expected }) => {
  expect(extraNumbers(number, offsets, type as OpportunityType, digits)).toEqual(expected)
})
test('mixed en el número más alto no produce NaN', () => {
  expect(extraNumbers(60000, [60000], 'mixed', 5)).toEqual([])
})
test('sin offsets', () => expect(extraNumbers(5, [], 'direct', 5)).toEqual([]))
test('formatNumber', () => {
  expect(formatNumber(123, 5)).toBe('00123')
  expect(formatNumber(119999, 5)).toBe('119999')
})
```
(47 casos generados ejecutando la función `wa()` original del bundle; ver spec §5.2.)

- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implementar** portando la función original. La parte no obvia (modo `mixed`) es exactamente:

```ts
// i = offset, s = posición 1-based, e = número, z = offsets, B = dígitos
// r = z[z.length-1] + z[0];  a = z[0]
// o = SPECIAL.has(a) && z.length===2 && z[1]===2*a && B===String(a).length
//   con SPECIAL = {33,333,3333,33333,333333,3333333}
// c = i + e + s
// si String(c).length > B:
//    l = (!o || (e !== a-1 && e !== a)) ? prev[s - (i/s - e)] + (s - (i/s - e))
//                                      : (e === a-1 ? 2*a+2 : a+1)
//    (prev = offsets ya recorridos incluyendo el actual; la suma es numérica)
// si no, si c > r: l = (z[0]+1) * (c - r)
// si no: l = c
```
`inverse`: posición impar → `i + (z[0]+1) - e`; par → `i + e`. `direct`: `i + e`. Cualquier resultado no finito se descarta (Review Focus 1).
- [ ] **Step 4:** PASS (47 casos + 3 pruebas).
- [ ] **Step 5: Commit** `feat(domain): oportunidades direct/inverse/mixed`

---

### Task 4: Teléfonos y rotación de vendedores

**Files:** Create `lib/domain/phone.ts`, `lib/domain/rotation.ts`, pruebas en `__tests__/phone.test.ts`, `__tests__/rotation.test.ts`

**Interfaces:**
- Produces: `normalizePhone(input: string): string | null`; `formatPhone(phone10: string, style: 'north' | 'center'): string`; `whatsappCode(countryCode: string | null | undefined): string`; `waLink(phone10: string, countryCode: string, text?: string): string`; `pickSeller<T>(sellers: T[], at: Date): T | null`.

- [ ] **Step 1: Pruebas que fallan**

```ts
expect(normalizePhone('+52 899 757 0034')).toBe('8997570034')
expect(normalizePhone('899-757-0034')).toBe('8997570034')
expect(normalizePhone('521 8997570034')).toBe('8997570034')
expect(normalizePhone('757 0034')).toBeNull()
expect(formatPhone('8997570034', 'north')).toBe('(899) 757 0034')
expect(formatPhone('5512345678', 'center')).toBe('(55) 12 34 56 78')
expect(whatsappCode('52')).toBe('521'); expect(whatsappCode('521')).toBe('521')
expect(whatsappCode('1')).toBe('1'); expect(whatsappCode('')).toBe('521')
expect(waLink('8997570034', '52', 'Hola\nMundo'))
  .toBe('https://api.whatsapp.com/send?phone=5218997570034&text=Hola%0AMundo')
expect(waLink('8997570034', '52')).toBe('https://api.whatsapp.com/send?phone=5218997570034')

const s = ['A', 'B', 'C']
const at = (m: number) => new Date(Date.UTC(2026, 9, 13, 18, m))
expect(pickSeller(s, at(0))).toBe('A'); expect(pickSeller(s, at(1))).toBe('B')
expect(pickSeller(s, at(3))).toBe('A'); expect(pickSeller(s, at(59))).toBe('C')
expect(pickSeller([], at(5))).toBeNull()
```
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implementar.** `pickSeller`: `sellers[at.getUTCMinutes() % sellers.length]` (equivale a las 60 ranuras del original; zonas de México tienen offset de horas enteras). `waLink` usa `encodeURIComponent`.
- [ ] **Step 4:** PASS. **Step 5: Commit** `feat(domain): teléfonos y rotación de vendedores`

---

### Task 5: Rutas de rifa y alias de origen

**Files:** Create `lib/domain/slugs.ts`, `__tests__/slugs.test.ts`

**Interfaces:**
- Produces: `type RafflePage = 'lista' | 'verificador' | 'boleto' | 'gracias'`; `type SlugCandidate = { code: string; page: RafflePage; source: 't'|'f'|'n'|'v'|null }`; `slugCandidates(segment: string): SlugCandidate[]` — interpretación literal primero, luego alias (solo para `lista`). El llamador elige el primer candidato cuyo `code` exista (comparación sin mayúsculas) y descarta `source` si `source_aliases_enabled` es false.

- [ ] **Step 1: Pruebas que fallan**

```ts
expect(slugCandidates('S245-lista')).toEqual([
  { code: 'S245', page: 'lista', source: null },
])
expect(slugCandidates('St245-lista')).toEqual([
  { code: 'St245', page: 'lista', source: null },
  { code: 'S245', page: 'lista', source: 't' },
])
expect(slugCandidates('Ss245-lista')[1]).toEqual({ code: 'S245', page: 'lista', source: null })
expect(slugCandidates('rifa-1-lista')[0]).toEqual({ code: 'rifa-1', page: 'lista', source: null })
expect(slugCandidates('s245-LISTA')[0]).toEqual({ code: 's245', page: 'lista', source: null })
expect(slugCandidates('S245-verificador')).toEqual([{ code: 'S245', page: 'verificador', source: null }])
expect(slugCandidates('S245-otra')).toEqual([])
expect(slugCandidates('pagos')).toEqual([])
```
- [ ] **Step 2:** FAIL. **Step 3: Implementar** (separar por último `-`, página en minúsculas; alias: si `code.length ≥ 3` y `code[1]` ∈ `s,t,f,n,v` (sin mayúsculas) → candidato `code[0] + code.slice(2)` con `source` = esa letra, salvo `s` → `null`). **Step 4:** PASS. **Step 5: Commit** `feat(domain): rutas de rifa y alias de origen`

---

### Task 6: Plantillas de mensajes

**Files:** Create `lib/domain/templates.ts`, `__tests__/templates.test.ts`

**Interfaces:**
- Consumes: `formatNumber` (Task 3).
- Produces:
  ```ts
  type ReservedTicket = { number: number; extra: number[] }
  type ReservationContext = {
    raffleName: string; digits: number; folio: string | null; signName: string | null
    tickets: ReservedTicket[]; replacements: { original: number; replacement: number }[]
    rejected: number[]; previousUnpaid: number[]
    fullName: string; phone: string; pricesText: string; paymentsUrl: string
    extraMessage: string; reservedAt: string | null
  }
  buildReservedBlock(ctx: ReservationContext): string
  renderTemplate(template: string, ctx: ReservationContext): string
  ```
  Palabras clave: `ENTER`→`\n`, `RAFFLE`, `RESERVED`→`buildReservedBlock`, `RESERDATE` (→ `"\n\n" + reservedAt` o `""`), `COMPLETENAME`, `CPHONE`, `PRICES`, `PAYMENTS`, `EXTRAMESSAGE` (→ `"\n\n" + extraMessage` o `""`). Se reemplazan en **una sola pasada** con la regex `/ENTER|RAFFLE|RESERVED|RESERDATE|COMPLETENAME|CPHONE|PRICES|PAYMENTS|EXTRAMESSAGE/g`, para que el texto insertado (nombres, premios) nunca se vuelva a procesar.

- [ ] **Step 1: Prueba que falla (texto exacto)**

```ts
const ctx: ReservationContext = {
  raffleName: 'SCM 245', digits: 5, folio: 'JUAN123456', signName: null,
  tickets: [{ number: 1, extra: [60001] }, { number: 9, extra: [60009] }],
  replacements: [{ original: 2, replacement: 9 }], rejected: [5], previousUnpaid: [7],
  fullName: 'JUAN PÉREZ', phone: '8991234567', pricesText: '1 BOLETO POR $59',
  paymentsUrl: 'https://demo.test/pagos', extraMessage: '', reservedAt: null,
}
expect(buildReservedBlock(ctx)).toBe(
  '*Folio:* JUAN123456\n\n' +
  '🎟️ *2 BOLETOS APARTADOS:*\n' +
  '*00001* (60001)\n' +
  '⚠️Boleto *00002* (Apartado por alguien más) reemplazado por *00009* (60009)\n' +
  '\n⚠️*Boletos RECHAZADOS:*\n*00005*\n' +
  '\nAdemás de lo anterior, estos *1* boletos apartados no pagados están a tu nombre:\n*00007*\n'
)
expect(renderTemplate('Hola, reservé del RAFFLE!!ENTER*Nombre:* COMPLETENAMEENTER*Cel:* CPHONEEXTRAMESSAGEENTERRESERVED', ctx))
  .toBe('Hola, reservé del SCM 245!!\n*Nombre:* JUAN PÉREZ\n*Cel:* 8991234567\n' + buildReservedBlock(ctx))
```
Reglas: la lista de apartados muestra los **no reemplazados**; los reemplazos van en su línea; oportunidades `(…)` solo si algún boleto tiene extras **y** el total ≤ 400; `folio` solo si no es null; `signName` → `SIGNO: *ARIES*\n` antes del encabezado; singular `1 BOLETO APARTADO`.
- [ ] **Step 2:** FAIL. **Step 3: Implementar.** **Step 4:** PASS. Agregar prueba: 401 boletos con extras → sin paréntesis.
- [ ] **Step 5: Commit** `feat(domain): plantillas de mensajes de WhatsApp`

---

### Task 7: Bitmap de boletos ocupados

**Files:** Create `lib/domain/bitmap.ts`, `__tests__/bitmap.test.ts`

**Interfaces:**
- Produces: `encodeBitmap(taken: Iterable<number>, startFrom: number, total: number): Uint8Array`; `isTaken(bits: Uint8Array, n: number, startFrom: number): boolean`; `countTaken(bits: Uint8Array): number`; `bitmapFromBase64(b64: string): Uint8Array`. Orden: índice `i = n - startFrom`, byte `i >> 3`, bit `i & 7` **LSB primero**. Longitud `ceil(total/8)`.

- [ ] **Step 1: Pruebas**

```ts
const b = encodeBitmap([1, 8, 9, 60000], 1, 60000)
expect(b.length).toBe(7500)
expect(b[0]).toBe(0b10000001) // números 1 y 8
expect(b[1]).toBe(0b00000001) // número 9
expect(isTaken(b, 60000, 1)).toBe(true); expect(isTaken(b, 2, 1)).toBe(false)
expect(countTaken(b)).toBe(4)
const z = encodeBitmap([0], 0, 10); expect(isTaken(z, 0, 0)).toBe(true)
expect(isTaken(b, 60001, 1)).toBe(false) // fuera de rango
```
- [ ] **Step 2–4:** FAIL → implementar → PASS. **Step 5: Commit** `feat(domain): bitmap de ocupados`

---

### Task 8: Esquema principal y configuración del cliente

**Files:** Create `supabase/migrations/0001_core.sql`, `lib/tenant-settings.ts`, `lib/__tests__/tenant-settings.test.ts`, `tests/db/helpers.ts`, `tests/db/schema.test.ts`, `.env.test` (no versionado; agregar a `.gitignore`)

**Interfaces:**
- Produces (SQL): todas las tablas del spec §3.1 con estas decisiones fijas: `tickets` PK `(raffle_id, sign, number)`, `sign smallint not null default 0`, `number int not null`, `status text check (status in ('reserved','in_review','paid'))`; `reservations.idempotency_key uuid unique not null`, `reservations.result jsonb` (respuesta guardada para idempotencia); `contacts` unique `(tenant_id, phone)`; `raffles` unique `(tenant_id, lower(code))`; `raffle_price_packages` unique `(raffle_id, qty)`; trigger `set_updated_at()` en todas.
- Produces (TS): `tenantSettingsSchema` (Zod, claves y defaults de spec §3.2), `type TenantSettings`, `parseSettings(json: unknown): TenantSettings`.
- Produces (pruebas): `tests/db/helpers.ts` → `sql` (cliente `postgres` con `SUPABASE_DB_URL`, `max: 60`), `createTenant(opts?): Promise<{ tenantId: string; raffleId: string; cleanup(): Promise<void> }>` (crea tenant con slug aleatorio, dominio `<slug>.test`, rifa `T001` de 1000 boletos, 5 dígitos, `start_from 1`, paquetes S245 de 1 y 10, 2 vendedores en rotación, `reservation_minutes 60`), `asUser(userId: string, fn: (tx) => Promise<T>)` (transacción con `set local role authenticated` y `set local request.jwt.claims = '{"sub": "<id>", "role": "authenticated"}'`), `asAnon(fn)`.

- [ ] **Step 0 (manual, usuario):** crear proyecto Supabase `lotto-staging` (dashboard o MCP `create_project`), copiar a `.env.test`: `SUPABASE_DB_URL` (conexión directa, puerto 5432), `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `PLATFORM_DOMAIN=panel.localhost`.
- [ ] **Step 1: Pruebas que fallan**

```ts
// lib/__tests__/tenant-settings.test.ts
expect(parseSettings({})).toMatchObject({ show_verified_badge: true, phone_format: 'north',
  after_reserve: 'whatsapp', unpaid_label: 'NO PAGADO', replace_taken_numbers: true,
  roulette_public: false, proof_upload_enabled: true })
expect(() => parseSettings({ after_reserve: 'email' })).toThrow()

// tests/db/schema.test.ts
test('PK impide boleto duplicado', async () => {
  const t = await createTenant()
  const ins = (n: number) => sql`insert into tickets(raffle_id, sign, number, tenant_id, reservation_id, contact_id, status)
     values (${t.raffleId}, 0, ${n}, ${t.tenantId}, ${resId}, ${contactId}, 'reserved')`
  await ins(5); await expect(ins(5)).rejects.toThrow(/duplicate key/)
  await t.cleanup()
})
test('código de rifa único sin mayúsculas', /* insertar 't001' en el mismo tenant → duplicate key */)
```
(`resId`/`contactId` creados en la prueba con inserts directos.)
- [ ] **Step 2:** `npm run test:unit -- tenant-settings` y `npm run test:db -- schema` → FAIL.
- [ ] **Step 3: Implementar** `0001_core.sql` y `lib/tenant-settings.ts`. Aplicar: `npm run db:push`.
- [ ] **Step 4:** ambas → PASS.
- [ ] **Step 5: Commit** `feat(db): esquema principal y configuración tipada`

---

### Task 9: Seguridad por fila (RLS), roles y vistas públicas

**Files:** Create `supabase/migrations/0002_rls.sql`, `tests/db/rls.test.ts`

**Interfaces:**
- Consumes: helpers de Task 8.
- Produces: `auth_role(p_tenant uuid) returns text` (`'superadmin'` si existe `members` con `tenant_id is null and role='superadmin'`; si no, el rol en ese tenant o `null`); `auth_seller_id(p_tenant uuid) returns uuid`. Políticas según spec §7.1. Vistas `public_tenant`, `public_raffles` (excluye `is_ready_for_sale=false`), `public_price_packages`, `public_payment_accounts` (`active`), `public_covers`, todas con `security_invoker = false` y **sin** columnas de contacto. `revoke insert, update, delete on all tables in schema public from anon, authenticated` + políticas `authenticated` para panel.

- [ ] **Step 1: Pruebas que fallan**

```ts
test('anon no puede insertar ni leer tablas', async () => {
  await expect(asAnon(tx => tx`insert into contacts(tenant_id, phone) values (${a.tenantId}, '8990000000')`)).rejects.toThrow(/permission denied/)
  await expect(asAnon(tx => tx`select * from contacts`)).rejects.toThrow(/permission denied/)
})
test('admin de A no ve datos de B', async () => {
  // userA admin de A; contacto en B
  expect(await asUser(userA, tx => tx`select * from contacts where tenant_id = ${b.tenantId}`)).toHaveLength(0)
  await expect(asUser(userA, tx => tx`update raffles set name='x' where id=${b.raffleId}`)).resolves.toHaveProperty('count', 0)
})
test('vendedor solo ve sus boletos', async () => { /* 2 boletos con seller distinto → ve 1 */ })
test('superadmin ve todo', async () => { /* ve contactos de A y B */ })
test('vista pública no expone teléfonos', async () => {
  const cols = await sql`select column_name from information_schema.columns where table_name='public_tenant'`
  expect(cols.map(c => c.column_name)).not.toContain('marketing')
})
```
(Usuarios de prueba: insertar en `auth.users` con `id = gen_random_uuid()` vía `sql` de servicio y en `members`.)
- [ ] **Step 2:** FAIL. **Step 3:** implementar y `npm run db:push`. **Step 4:** PASS.
- [ ] **Step 5: Commit** `feat(db): RLS por cliente y rol, vistas públicas`

---

### Task 10: Gemelas SQL de la lógica de dominio

**Files:** Create `supabase/migrations/0003_domain_sql.sql`, `tests/db/parity.test.ts`

**Interfaces:**
- Consumes: `priceFor`, `extraNumbers`, `pickSeller` (Tasks 2–4) y el JSON de casos de Task 3.
- Produces: `price_for(p_raffle_id uuid, p_qty int) returns numeric` (lee `raffle_price_packages`; mismo algoritmo); `extra_numbers(p_number int, p_offsets int[], p_type text, p_digits int) returns int[]`; `pick_seller(p_tenant_id uuid, p_raffle_id uuid, p_at timestamptz) returns uuid` (vendedores de `raffle_sellers` o, si vacío, `sellers.in_rotation` del tenant, ordenados por `sort_order, id`; índice `extract(minute from p_at at time zone 'UTC') % n`).

- [ ] **Step 1: Pruebas de paridad**

```ts
test.each(cases)('extra_numbers = TS %#', async (c) => {
  const [{ r }] = await sql`select extra_numbers(${c.number}, ${c.offsets}::int[], ${c.type}, ${c.digits}) as r`
  expect(r).toEqual(c.expected)
})
test('mixed tope sin NaN', async () => { /* extra_numbers(60000, '{60000}', 'mixed', 5) = '{}' */ })
test.each([1, 2, 10, 11, 17, 37])('price_for(%i) = priceFor', async (q) => { /* compara con priceFor(paquetes del tenant de prueba, q) */ })
test('pick_seller rota por minuto', async () => { /* minuto 0 → vendedor 1; minuto 1 → vendedor 2 */ })
```
- [ ] **Step 2:** FAIL. **Step 3:** implementar (plpgsql) y `npm run db:push`. **Step 4:** PASS.
- [ ] **Step 5: Commit** `feat(db): gemelas SQL de precio, oportunidades y rotación`

---

### Task 11: RPCs de lectura pública (bitmap, búsqueda, azar)

**Files:** Create `supabase/migrations/0004_public_read.sql`, `tests/db/public-read.test.ts`

**Interfaces:**
- Consumes: `decodeBitmap/isTaken` (Task 7) para verificar.
- Produces: `get_taken_bitmap(p_raffle_id uuid, p_sign int default 0) returns text` (**base64** del bitmap, mismo orden de bits que Task 7); `search_numbers(p_raffle_id uuid, p_mode text, p_query text, p_sign int default 0, p_limit int default 200) returns int[]` (`exact`: `p_query::int` si disponible; `contains`: disponibles cuyo `lpad(n::text, digits, '0') like '%'||q||'%'`, orden ascendente); `random_available(p_raffle_id uuid, p_count int, p_sign int default 0) returns int[]` (`p_count` acotado a 1000, sin repetidos, solo disponibles). Las tres `security definer`, `grant execute … to service_role` únicamente.

- [ ] **Step 1: Pruebas**

```ts
// rifa de prueba: 1000 boletos; ocupar 1, 8, 9, 1000
test('bitmap coincide con TS', async () => {
  const [{ b }] = await sql`select get_taken_bitmap(${raffleId}) as b`
  const bits = bitmapFromBase64(b)
  expect(bits.length).toBe(125)
  expect([1, 8, 9, 1000].every(n => isTaken(bits, n, 1))).toBe(true)
  expect(countTaken(bits)).toBe(4)
})
test('start_from 0 usa el bit 0', /* rifa start_from 0 con boleto 0 ocupado → isTaken(bits,0,0) */)
test('search exact disponible y ocupado', /* exact '10' → [10]; exact '9' → [] */)
test('search contains', /* contains '99' → incluye 99, 199, 990…; no incluye ocupados */)
test('random_available', /* count 50 → 50 distintos, ninguno ocupado, todos en [1,1000] */)
test('random_available acota a 1000', /* count 5000 en rifa de 1000 con 4 ocupados → 996 */)
test('anon no puede ejecutar', /* asAnon select get_taken_bitmap → permission denied */)
```
- [ ] **Step 2–4:** FAIL → implementar + `db:push` → PASS.
- [ ] **Step 5: Commit** `feat(db): lectura pública de boletos`

---

### Task 12: Apartado atómico, contacto y límites de uso

**Files:** Create `supabase/migrations/0005_reserve.sql`, `tests/db/reserve.test.ts`

**Interfaces:**
- Consumes: `price_for`, `extra_numbers`, `pick_seller`, `random_available`.
- Produces:
  - `hit_rate_limit(p_key text, p_max int, p_window interval) returns boolean` (true = permitido; upsert en `rate_limits` con `window_start = date_bin(p_window, now(), 'epoch')`).
  - `lookup_contact(p_tenant_id uuid, p_phone text, p_client_ip text) returns jsonb` → `{exists, name, last_name, state, blocked, unpaid:[{raffle_code, number, sign}]}`; límite 30/IP.
  - `reserve_tickets(p_payload jsonb, p_client_ip text) returns jsonb` — algoritmo y forma de salida exactos del spec §4.5. Errores: `raise exception using errcode = 'P0001', message = '<código>'` con códigos `closed | blocked | invalid_input | rate_limited | not_found`. Folio: nombre sin acentos (`unaccent` no garantizado → `translate()` con tabla ÁÉÍÓÚÜáéíóúü→AEIOUUaeiouu, conservar Ñ), solo letras, 4 primeras en mayúsculas rellenadas con `X`, + `lpad((floor(random()*999998)+1)::text, 6, '0')`. Broadcast: `perform realtime.send(jsonb_build_object('numbers', <array>), 'tickets_changed', 'raffle:'||raffle_id, false)` (envuelto en `begin … exception when others then null` para no romper el apartado si Realtime falla).

- [ ] **Step 1: Pruebas que fallan**

```ts
const payload = (o = {}) => ({ raffle_id: raffleId, phone: '8991234567', name: 'Juan', last_name: 'Pérez',
  state: 'TAMAULIPAS', numbers: [10, 11], sign: null, source: null, idempotency_key: crypto.randomUUID(), ...o })
const reserve = (p: object, ip = '1.1.1.1') => sql`select reserve_tickets(${sql.json(p)}, ${ip}) as r`.then(x => x[0].r)

test('aparta y calcula total', async () => {
  const r = await reserve(payload())
  expect(r.ok).toEqual([10, 11]); expect(r.total).toBe(118); expect(r.folio).toMatch(/^JUAN\d{6}$/)
  expect(r.seller_phone).toMatch(/^\d{10}$/)
})
test('50 en paralelo por el mismo número: gana exactamente 1', async () => {
  const rs = await Promise.all(Array.from({ length: 50 }, (_, i) =>
    reserve(payload({ numbers: [500], phone: `89900000${String(i).padStart(2, '0')}` }), `10.0.0.${i}`)
      .catch(e => ({ error: e.message }))))
  expect(rs.filter((r: any) => r.ok?.includes(500))).toHaveLength(1)
})
test('reemplaza tomados cuando replace_taken_numbers', async () => {
  await reserve(payload({ numbers: [20] }))
  const r = await reserve(payload({ numbers: [20], phone: '8997777777' }), '2.2.2.2')
  expect(r.replaced).toHaveLength(1); expect(r.replaced[0].original).toBe(20)
})
test('rechaza tomados cuando replace_taken_numbers=false', /* settings → rejected [20] */)
test('idempotente', async () => {
  const p = payload({ numbers: [30] }); const a = await reserve(p); const b = await reserve(p)
  expect(b).toEqual(a)
})
test('rifa vencida → closed', /* draw_date ayer → rejects /closed/ */)
test('contacto bloqueado → blocked', /* contacts.blocked=true → rejects /blocked/ */)
test('fuera de rango → invalid_input', /* numbers [0] con start_from 1; [1001] */)
test('start_from 0 acepta el 0', /* rifa start_from 0 → ok [0] */)
test('más de max_per_reservation → invalid_input', /* 501 números */)
test('límite por teléfono', /* 6 apartados seguidos mismo teléfono distinta IP → el 6º rate_limited */)
test('folio con nombre corto y acentos', async () => {
  expect((await reserve(payload({ name: 'Jo', numbers: [40] }))).folio).toMatch(/^JOXX\d{6}$/)
  expect((await reserve(payload({ name: 'José', numbers: [41], phone: '8995555555' }), '3.3.3.3')).folio).toMatch(/^JOSE\d{6}$/)
})
test('extra_numbers guardados', /* rifa con offsets [1000] direct → tickets.extra_numbers = {1010} para el 10 */)
test('lookup_contact devuelve no pagados', /* tras apartar 10,11 → unpaid tiene 2; blocked false */)
```
- [ ] **Step 2:** FAIL. **Step 3:** implementar + `db:push`. **Step 4:** PASS (correr 3 veces la de concurrencia para descartar falsos verdes).
- [ ] **Step 5: Commit** `feat(db): apartado atómico, contacto y límites de uso`

---

### Task 13: Verificador, comprobante y liberación automática

**Files:** Create `supabase/migrations/0006_jobs.sql`, `tests/db/verifier-and-jobs.test.ts`

**Interfaces:**
- Produces:
  - `mask_name(p text) returns text` → primeras 3 letras + `***` (si < 3 letras: las que haya + `***`); `''` → `''`.
  - `lookup_tickets(p_tenant_id uuid, p_raffle_id uuid, p_query text, p_cursor int default null, p_client_ip text default null) returns jsonb` → `{items:[{number, sign, status, extra_numbers, admin_comment, holder, reserved_at, paid_at}], next_cursor}`; consulta de 10 dígitos = teléfono, otra = número; orden por `number`; página 500; límite 30/IP.
  - `attach_proof(p_tenant_id uuid, p_raffle_id uuid, p_phone text, p_storage_path text) returns uuid` → crea `payment_proofs(pending)` y pasa `reserved`→`in_review` de ese contacto en esa rifa; si no hay `reserved` → error `no_reserved_tickets`; límite 5 / 10 min por teléfono.
  - `release_expired() returns int` (cuántos liberó) + `cron.schedule('release-expired', '*/5 * * * *', 'select public.release_expired()')`; bucket privado `proofs` y público `public-assets` creados en la migración (`insert into storage.buckets`).

- [ ] **Step 1: Pruebas**

```ts
test('mask_name', async () => {
  const q = async (s: string) => (await sql`select mask_name(${s}) as m`)[0].m
  expect(await q('JUAN')).toBe('JUA***'); expect(await q('JO')).toBe('JO***'); expect(await q('ÑOÑO')).toBe('ÑOÑ***')
})
test('lookup por teléfono y por número, enmascarado', /* holder = 'JUA*** PÉR***'; por número '10' → 1 item */)
test('attach_proof mueve a in_review', /* status in_review; proof pending */)
test('attach_proof sin apartados → no_reserved_tickets', )
test('release_expired libera solo reserved vencidos', async () => {
  // reserva A vencida (expires_at = now()-1min) reserved; reserva B vencida pero in_review; C vigente
  const [{ n }] = await sql`select release_expired() as n`
  expect(n).toBe(/* boletos de A */ 2)
  // tickets de A ya no existen y están en released_tickets con reason 'expired'; B y C intactos
})
test('reservation_minutes null nunca vence', )
```
- [ ] **Step 2–4:** FAIL → implementar + `db:push` → PASS. Verificar en el dashboard que el job `release-expired` aparece en `cron.job`.
- [ ] **Step 5: Commit** `feat(db): verificador, comprobantes y liberación automática`

---

### Task 14: Resolución del cliente por dominio, tema y sitio demo

**Files:** Create `lib/tenant.ts`, `lib/theme.ts`, `lib/supabase/{server,browser,service}.ts`, `middleware.ts` (o `proxy.ts` si Next ≥ 16), `app/(public)/layout.tsx`, `app/(public)/page.tsx`, `app/not-configured/page.tsx`, `supabase/seed.sql`, `lib/__tests__/tenant.test.ts`, `lib/__tests__/theme.test.ts`, `playwright.config.ts`, `e2e/smoke.spec.ts`

**Interfaces:**
- Consumes: `serverEnv` (Task 1), `parseSettings` (Task 8), vista `public_tenant` (Task 9).
- Produces: `normalizeHost(host: string): string`; `hostToLookup(host: string, search: URLSearchParams, platformDomain: string): { kind: 'platform' } | { kind: 'slug'; slug: string } | { kind: 'domain'; domain: string }`; `getTenant(): Promise<PublicTenant>` (lee header `x-tenant-id`, cache por request); `themeVars(brandColor: string, invert: boolean): Record<'--brand'|'--brand-contrast'|'--brand-soft', string>`; `createServiceClient()` (solo servidor). Header de request `x-tenant-id`.

- [ ] **Step 1: Pruebas unitarias**

```ts
expect(normalizeHost('WWW.RifasX.com:443')).toBe('rifasx.com')
expect(hostToLookup('demo.localhost:3000', new URLSearchParams(), 'panel.app')).toEqual({ kind: 'slug', slug: 'demo' })
expect(hostToLookup('localhost:3000', new URLSearchParams('tenant=demo'), 'panel.app')).toEqual({ kind: 'slug', slug: 'demo' })
expect(hostToLookup('panel.app', new URLSearchParams(), 'panel.app')).toEqual({ kind: 'platform' })
expect(hostToLookup('www.rifasx.com', new URLSearchParams(), 'panel.app')).toEqual({ kind: 'domain', domain: 'rifasx.com' })
expect(themeVars('#CB3C35', false)).toEqual({ '--brand': '#CB3C35', '--brand-contrast': '#FFFFFF', '--brand-soft': '#CB3C351A' })
expect(themeVars('#F5D000', true)['--brand-contrast']).toBe('#111111')
```
- [ ] **Step 2:** FAIL. **Step 3: Implementar.** Middleware: resuelve con caché `Map` de 60 s (consulta `tenant_domains`/`tenants` con service client vía `fetch` REST de Supabase), pone `x-tenant-id`; host desconocido → rewrite a `/not-configured`; `status='suspended'` → rewrite a `/not-configured?m=suspended` ("Sitio en mantenimiento"). Layout público: `<html style={themeVars(...)}>`, fuente Poppins (`next/font/google`), `<title>` = nombre del cliente, `meta theme-color` = color de marca. `page.tsx`: muestra logo y nombre (el home completo es del Plan 2). `seed.sql` (spec §10): tenant `demo` (`#CB3C35`), dominio `demo.localhost`, rifa `D001` 60 000 boletos 5 dígitos con paquetes S245, 3 vendedores, 2 cuentas de pago.
- [ ] **Step 4:** `npm run test:unit` → PASS. Aplicar seed: `psql "$SUPABASE_DB_URL" -f supabase/seed.sql` (o `npx supabase db execute`).
- [ ] **Step 5: E2E de humo**

```ts
// e2e/smoke.spec.ts  (baseURL http://demo.localhost:3000, webServer: npm run dev)
test('resuelve el cliente demo y aplica su tema', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveTitle(/Demo/)
  const brand = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--brand').trim())
  expect(brand).toBe('#CB3C35')
})
test('host desconocido', async ({ page }) => {
  await page.goto('http://nadie.localhost:3000/')
  await expect(page.getByText('Sitio no configurado')).toBeVisible()
})
```
Run: `npx playwright install chromium && npm run e2e` → PASS.
- [ ] **Step 6: Commit** `feat: resolución de cliente por dominio, tema y sitio demo`

---

## Al terminar este plan

- `npm run test:unit`, `npm run test:db`, `npm run e2e` en verde.
- Escribir **Plan 2 — Sitio público** (home, lista con grid virtualizado + Realtime, maquinita, modal de apartado vía route handler `POST /api/reserve` que llama `reserve_tickets` con la IP, verificador + subida `POST /api/proofs`, boleto, pagos, páginas simples).
