# Plan 2 — Sitio público

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** El sitio público completo de cada cliente: home, lista de boletos con cuadrícula en vivo, buscador y maquinita, apartado con WhatsApp, verificador con subida de comprobante, boleto digital, página de gracias, pagos y páginas simples.

**Architecture:** Páginas Server Components que leen las vistas `public_*` (clave anon) y, para configuración privada (settings, plantillas, vendedores), un módulo server-only con service role. Toda llamada a RPCs públicas pasa por Route Handlers en `app/api/**` cuya lógica vive en `lib/api/*.ts` (funciones `(req: Request) => Promise<Response>` probadas contra la BD de staging). Los componentes interactivos (cuadrícula, maquinita, modal, subida) son Client Components que solo hablan con esos handlers.

**Tech Stack:** Next.js 16.4 (proxy.ts, Cache Components activo), React 19, Tailwind 4, Supabase (supabase-js + Realtime broadcast), `@tanstack/react-virtual`, `isomorphic-dompurify`, `browser-image-compression`, `html-to-image`, Vitest, Playwright.

**Spec:** [`docs/superpowers/specs/2026-10-13-plataforma-rifas-design.md`](../specs/2026-10-13-plataforma-rifas-design.md) §2, §4, §5, §6.1–6.2, §7, §8. Decisiones y pendientes heredados: [`2026-10-14-plan-1-pendientes.md`](2026-10-14-plan-1-pendientes.md).

**Fuera de este plan:** `/ruleta` y ganadores (Plan 4), panel (Plan 3), pixeles y pago con tarjeta (v2).

## Global Constraints

- Next.js **16.4**: antes de escribir código de Next leer la guía correspondiente en `node_modules/next/dist/docs/` (AGENTS.md). Interceptor = `proxy.ts`. `cacheComponents: true` sigue activo; datos de request dentro de `<Suspense>`.
- Todo texto visible en **español de México**. Moneda `MXN`. Teléfonos de **10 dígitos** (normalizar con `normalizePhone`, que acepta `+52`).
- `SUPABASE_SERVICE_ROLE_KEY` y `lib/supabase/service.ts` **solo en servidor**; ningún Client Component importa `lib/public-data.ts`, `lib/api/*` ni `lib/supabase/server|service`.
- RPCs públicas (`get_taken_bitmap`, `search_numbers`, `random_available`, `lookup_contact`, `reserve_tickets`, `lookup_tickets`, `attach_proof`) **solo** desde Route Handlers con service role, y **siempre** después de verificar que la rifa pertenece al cliente de la request (`public_raffles` con `tenant_id` = header `x-tenant-id`).
- Los handlers **no** llaman `hit_rate_limit` con llaves `reserve:*` (reserve_tickets ya limita; ruling del Plan 1).
- IP del cliente: primer valor de `x-forwarded-for`, si no `x-real-ip`, si no `null` (las RPCs usan `'unknown'`).
- Errores 40P01/40001 en `reserve_tickets`: reintentar **una vez** con la misma `idempotency_key`.
- Diseño mobile-first; contenedor máx **520 px**; tokens CSS `--brand`, `--brand-contrast`, `--brand-soft` (clases `bg-brand`, `text-brand-contrast`, …); fuente Poppins.
- Comprobante ≤ **10 MB**, tipos `image/jpeg|png|webp`, `application/pdf`; el navegador comprime imágenes a ≤ 2 MB, 1600 px, JPG calidad 0.85.
- Ruta de objeto del comprobante: `<tenant_id>/<raffle_id>/<phone>/<uuid>.<ext>` en bucket `proofs`.
- Commits terminan con línea en blanco + `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Doble clic / reintento de red al apartar** — una sola reserva por envío del modal (misma `idempotency_key` mientras el modal siga abierto). Prueba en Task 4 (misma llave dos veces → mismo `result`) y Task 9 (doble clic → una petición en vuelo).
2. **Teléfono con formato humano** (`"+52 899 123 4567"`) en apartado, contacto, verificador y comprobante — se acepta. Pruebas en Tasks 3, 4 y 5.
3. **Número tomado por otra persona entre la selección y el envío** — el modal muestra apartados / reemplazados / rechazados y el mensaje de WhatsApp lo refleja. Pruebas en Task 4 (respuesta y mensaje) y Task 9 (resumen visible).
4. **Código de rifa con otras mayúsculas o alias** (`/d001-lista`, `/Dt001-lista` con alias activos) — abre la misma rifa. Prueba en Task 7.
5. **Imagen de comprobante enorme o tipo no permitido** — el servidor responde 413/415 con mensaje en español y no queda objeto en Storage. Prueba en Task 5.

---

## Estructura de archivos

```
lib/
  public-data.ts              server-only: lecturas para páginas (vistas + config privada)
  request.ts                  tenantIdFrom(req), clientIp(req)
  api/
    errors.ts                 RpcErrorCode, errorResponse(), MESSAGES
    raffle-read.ts            handleBitmap, handleSearch, handleRandom
    contact.ts                handleContact
    tickets.ts                handleTickets
    reserve.ts                handleReserve
    proofs.ts                 handleProof
    __tests__/                (unit: errors, request)
  domain/
    dates.ts                  formatReservedAt
    signs.ts                  SIGNS, signName
    states.ts                 MX_STATES
    reservation-message.ts    buildReservationMessage, DEFAULT_RESERVATION_TEMPLATE, pricesText
app/
  api/raffles/[raffleId]/{bitmap,search,random}/route.ts
  api/contact/route.ts, api/tickets/route.ts, api/reserve/route.ts, api/proofs/route.ts
  (public)/layout.tsx         + Header, TrustBar, WhatsAppFab, Footer, SplashLoader
  (public)/page.tsx           home
  (public)/[slug]/page.tsx    despacha lista | verificador | boleto | gracias
  (public)/pagos/page.tsx, cerrado/page.tsx, agotados/page.tsx, aviso-privacidad/page.tsx
  not-found.tsx               404 en español
components/public/            componentes del sitio (ver cada task)
tests/db/api-*.test.ts        handlers contra staging
e2e/*.spec.ts                 recorridos con el cliente demo
supabase/seed.sql             + rifa D100K (100 000 boletos, 20 000 ocupados)
```

---

### Task 1: Capa de datos pública, dependencias y 404

**Files:** Create `lib/public-data.ts`, `lib/request.ts`, `lib/__tests__/request.test.ts`, `tests/db/public-data.test.ts`, `app/not-found.tsx`. Modify `lib/tenant.ts` (tipo y select de `PublicTenant`), `vitest.config.ts`, `supabase/seed.sql`, `package.json`.

**Interfaces:**
- Consumes: vistas `public_tenant`, `public_raffles`, `public_price_packages`, `public_covers`, `public_payment_accounts`; tablas `tenants` (settings, templates), `sellers`, `raffle_sellers` vía service role; `parseSettings`; `PricePackage`.
- Produces:
  ```ts
  // lib/tenant.ts — PublicTenant gana: phone_country_code: string; primary_phone: string | null;
  //   facebook_id, instagram_id, whatsapp_channel_url, payment_warning_text, privacy_notice_html: string | null;
  //   faq: { q: string; a: string }[]; allowed_states: string[]
  // lib/public-data.ts ('server-only')
  type PublicRaffle = { id; tenant_id; code; name; title; total_tickets; digits; start_from; draw_date: string | null;
    date_mode: 'DATE'|'SOLD_OUT'; is_active; opportunity_type: OpportunityType; opportunity_offsets: number[];
    is_sign; is_free; free_redirect_whatsapp; show_taken; max_per_reservation; prize_images: string[];
    ticket_prize_image; prize_html; winner_name; winner_ticket; winner_image; currency }   // snake_case = columnas
  type TenantConfig = { settings: TenantSettings; templates: { reservation?: string; payment_confirmed?: string; reminder?: string } }
  getTenantConfig(tenantId: string): Promise<TenantConfig>
  listPublicRaffles(tenantId: string): Promise<PublicRaffle[]>           // draw_date desc nulls last
  getPublicRaffleByCode(tenantId: string, code: string): Promise<PublicRaffle | null>  // sin mayúsculas, match exacto
  getPublicRaffleById(tenantId: string, raffleId: string): Promise<PublicRaffle | null>
  getPricePackages(raffleId: string): Promise<PricePackage[]>            // qty asc
  getCovers(tenantId: string): Promise<{ id: string; image_url: string; raffle_id: string | null }[]>  // sort_order
  getPaymentAccounts(tenantId: string): Promise<PaymentAccount[]>        // sort_order; PaymentAccount = columnas de la vista
  getRotationSellers(tenantId: string, raffleId: string | null): Promise<{ name: string; phone: string }[]>
     // raffle_sellers de la rifa si hay; si no, sellers in_rotation del tenant; orden sort_order, id (igual que pick_seller)
  isRaffleClosed(r: PublicRaffle, now?: Date): boolean   // !is_active || (date_mode==='DATE' && draw_date < now)
  // lib/request.ts
  tenantIdFrom(req: Request): string | null              // header x-tenant-id
  clientIp(req: Request): string | null
  ```
- Seed: rifa `D100K` (100 000 boletos, 6 dígitos, `show_taken` true, mismos paquetes) con 20 000 boletos `paid` (números `n*5` para n=1..20000) de un contacto `8990009999`.

- [ ] **Step 1:** `npm i @tanstack/react-virtual isomorphic-dompurify browser-image-compression html-to-image`. En `vitest.config.ts` agregar alias `server-only` → archivo vacío `tests/stubs/server-only.ts` (ambos proyectos).
- [ ] **Step 2: Pruebas que fallan**
  ```ts
  // lib/__tests__/request.test.ts
  const r = (h: Record<string,string>) => new Request('http://x/', { headers: h })
  expect(clientIp(r({ 'x-forwarded-for': '1.2.3.4, 10.0.0.1' }))).toBe('1.2.3.4')
  expect(clientIp(r({ 'x-real-ip': '5.6.7.8' }))).toBe('5.6.7.8')
  expect(clientIp(r({}))).toBeNull()
  expect(tenantIdFrom(r({ 'x-tenant-id': 'abc' }))).toBe('abc')
  // tests/db/public-data.test.ts (createTenant)
  // getPublicRaffleByCode(t, 't001') devuelve la rifa T001; de otro tenant → null
  // getPricePackages → [{qty:1,total:59},{qty:10,total:590}]
  // getRotationSellers(t, raffle) → 2 vendedores en orden; con raffle_sellers de 1 → solo ese
  // getTenantConfig: settings con defaults; templates {} por defecto
  // isRaffleClosed: draw_date ayer → true; SOLD_OUT con fecha pasada e is_active → false
  ```
- [ ] **Step 3:** FAIL. **Step 4:** implementar; `app/not-found.tsx` con "Página no encontrada" y enlace "Volver al inicio". Seed D100K y `npm run db:seed`.
- [ ] **Step 5:** `npm run test:unit`, `npm run test:db -- public-data` → PASS; `npm run build` OK.
- [ ] **Step 6: Commit** `feat: capa de datos pública y utilidades de request`

---

### Task 2: Mensaje de apartado, fechas, signos, estados y errores

**Files:** Create `lib/domain/dates.ts`, `signs.ts`, `states.ts`, `reservation-message.ts`, `lib/api/errors.ts` y pruebas en `lib/domain/__tests__/` y `lib/api/__tests__/`.

**Interfaces:**
- Consumes: `renderTemplate`, `ReservationContext`, `formatNumber`, `waLink`, `PricePackage`.
- Produces:
  ```ts
  SIGNS: readonly string[]  // índice 0..11 = signo 1..12
  signName(sign: number | null): string | null
  MX_STATES: readonly string[]  // 32 entidades en MAYÚSCULAS sin acentos + 'ESTADOS UNIDOS'
  formatReservedAt(d: Date, timeZone: string): string
  pricesText(packages: PricePackage[]): string           // líneas "1 BOLETO POR $59" / "N BOLETOS POR $X" separadas por \n
  DEFAULT_RESERVATION_TEMPLATE: string
  buildReservationMessage(input: {
    template: string | undefined; raffleName: string; digits: number; showFolio: boolean;
    result: ReserveResult; fullName: string; phone: string; sign: number | null;
    packages: PricePackage[]; paymentsUrl: string; extraMessage: string; reservedAtLabel: string | null }): string
  type ReserveResult = { reservation_id: string; folio: string; ok: number[];
    replaced: { original: number; replacement: number }[]; rejected: number[];
    extra_numbers: Record<string, number[]>; total: number; currency: string;
    seller_phone: string; previous_unpaid: { number: number }[] }
  // lib/api/errors.ts
  type RpcErrorCode = 'closed'|'blocked'|'invalid_input'|'rate_limited'|'not_found'|'no_reserved_tickets'|'file_too_large'|'unsupported_type'|'internal'
  MESSAGES: Record<RpcErrorCode, string>
  rpcErrorCode(err: { message?: string } | null): RpcErrorCode   // mensajes P0001 conocidos → código; otro → 'internal'
  errorResponse(code: RpcErrorCode): Response   // JSON { error, message } con status
  ```
  Status: invalid_input 400, blocked 403, not_found 404, closed 409, file_too_large 413, unsupported_type 415, no_reserved_tickets 422, rate_limited 429, internal 500.
  Mensajes exactos:
  `closed` "Esta rifa ya está cerrada." · `blocked` "No es posible apartar con este número, contáctanos." · `rate_limited` "Demasiados intentos, espera un minuto." · `invalid_input` "Revisa los datos e intenta de nuevo." · `not_found` "No encontramos la rifa." · `no_reserved_tickets` "No tienes boletos apartados en esta rifa." · `file_too_large` "El archivo es muy grande (máx 10 MB)." · `unsupported_type` "Sube una imagen (JPG, PNG, WEBP) o PDF." · `internal` "Ocurrió un error, intenta de nuevo."
  `DEFAULT_RESERVATION_TEMPLATE` = `"Hola, aparté boletos de RAFFLE!!ENTER————————————ENTER*Nombre:* COMPLETENAMEENTER*Celular:* CPHONEEXTRAMESSAGEENTERENTERRESERVEDENTERPRICESENTERENTERPara pagar: PAYMENTSRESERDATE"`.

- [ ] **Step 1: Pruebas que fallan**
  ```ts
  expect(signName(1)).toBe('Aries'); expect(signName(12)).toBe('Piscis'); expect(signName(0)).toBeNull()
  expect(MX_STATES).toHaveLength(33); expect(MX_STATES).toContain('NUEVO LEON')
  expect(formatReservedAt(new Date('2026-10-17T02:30:00Z'), 'America/Monterrey'))
    .toBe('16 de oct de 2026, 8:30 pm (hora Nuevo León)')
  expect(formatReservedAt(new Date('2026-10-17T02:30:00Z'), 'America/Mexico_City')).toBe('16 de oct de 2026, 8:30 pm (hora CDMX)')
  expect(pricesText([{qty:1,total:59},{qty:10,total:590}])).toBe('1 BOLETO POR $59\n10 BOLETOS POR $590')
  // buildReservationMessage con template undefined usa DEFAULT; contiene '*1 BOLETO APARTADO:*' ... ;
  //   con replaced → línea '⚠️Boleto *00002* (Apartado por alguien más) reemplazado por *00009*';
  //   showFolio false → sin '*Folio:*'; sign 3 → 'SIGNO: *GÉMINIS*'
  expect(rpcErrorCode({ message: 'closed' })).toBe('closed')
  expect(rpcErrorCode({ message: 'algo raro' })).toBe('internal')
  const res = errorResponse('rate_limited'); expect(res.status).toBe(429)
  expect(await res.json()).toEqual({ error: 'rate_limited', message: 'Demasiados intentos, espera un minuto.' })
  ```
  Etiquetas de zona horaria (del original): Chihuahua "hora Chihuahua", Mexico_City "hora CDMX", Hermosillo "hora Sonora", Mazatlan "hora Sinaloa", Monterrey "hora Nuevo León", Guadalajara "hora Jalisco"; otras → sin paréntesis. Meses: ene feb mar abr may jun jul ago sep oct nov dic; hora 12 h con `am`/`pm`.
- [ ] **Step 2:** FAIL. **Step 3:** implementar (`formatReservedAt` con `Intl.DateTimeFormat(...).formatToParts` en la zona dada; `buildReservationMessage` arma `ReservationContext` — tickets = `result.ok` con extras de `result.extra_numbers`, replacements, rejected, previousUnpaid — y llama `renderTemplate`; `signName` en MAYÚSCULAS dentro del mensaje). **Step 4:** PASS. **Step 5: Commit** `feat(domain): mensaje de apartado, fechas, signos y errores`

---

### Task 3: API de lectura (ocupados, búsqueda, azar, contacto, boletos)

**Files:** Create `lib/api/raffle-read.ts`, `lib/api/contact.ts`, `lib/api/tickets.ts`, `app/api/raffles/[raffleId]/bitmap/route.ts`, `.../search/route.ts`, `.../random/route.ts`, `app/api/contact/route.ts`, `app/api/tickets/route.ts`, `tests/db/api-read.test.ts`.

**Interfaces:**
- Consumes: `tenantIdFrom`, `clientIp`, `getPublicRaffleById`, `errorResponse`, `rpcErrorCode`, `normalizePhone`, `createServiceClient`.
- Produces (todas `GET`, JSON; tenant faltante → 404 `not_found`; rifa de otro tenant → 404):
  - `handleBitmap(req, raffleId)` → `?sign=` (0 por defecto; 1–12 obligatorio si `is_sign`, si falta → 400) → `{ raffleId, total, startFrom, digits, sign, bitmap }` (base64). Header `Cache-Control: no-store`.
  - `handleSearch(req, raffleId)` → `?mode=exact|contains&q=&sign=` → `{ numbers: number[] }`.
  - `handleRandom(req, raffleId)` → `?count=&sign=` (1..1000; fuera → 400) → `{ numbers: number[] }`.
  - `handleContact(req)` → `?phone=` → resultado de `lookup_contact` sin cambios; teléfono inválido → 400.
  - `handleTickets(req)` → `?raffleId=&q=&cursor=` → resultado de `lookup_tickets`.
  Los `route.ts` solo hacen `export const GET = (req, ctx) => handleX(req, (await ctx.params).raffleId)` (según la firma de Route Handlers de Next 16 en los docs).

- [ ] **Step 1: Pruebas** (Request con header `x-tenant-id`; tenant de `createTenant`):
  ```ts
  // bitmap: ocupar 1 y 8 → isTaken(bitmapFromBase64(body.bitmap), 8, 1) true; total 1000
  // bitmap de rifa de otro tenant → 404 { error: 'not_found' }
  // sin x-tenant-id → 404
  // search contains '99' → incluye 99; random count 5 → 5 distintos; count 0 → 400
  // contact phone '+52 899 123 4567' tras apartar con 8991234567 → exists true
  // contact phone '123' → 400 invalid_input
  // tickets q = teléfono → items con holder enmascarado; 31 llamadas misma IP → 429 rate_limited
  ```
- [ ] **Step 2–4:** FAIL → implementar → PASS (`npm run test:db -- api-read`).
- [ ] **Step 5: Commit** `feat(api): lectura pública de boletos, contacto y verificador`

---

### Task 4: API de apartado

**Files:** Create `lib/api/reserve.ts`, `app/api/reserve/route.ts`, `tests/db/api-reserve.test.ts`.

**Interfaces:**
- Consumes: Tasks 1–3; `reserve_tickets(payload, ip)`; `buildReservationMessage`; `getTenantConfig`, `getPricePackages`, `getPublicRaffleById`, `loadPublicTenant`; `waLink`, `normalizePhone`, `formatReservedAt`.
- Produces: `handleReserve(req: Request): Promise<Response>` — `POST` JSON
  ```ts
  body: { raffleId: string; phone: string; name: string; lastName: string; state: string;
          numbers: number[]; sign: number | null; source: 't'|'f'|'n'|'v'|null; idempotencyKey: string }  // Zod
  200: { result: ReserveResult; next: { kind: 'whatsapp'; url: string } | { kind: 'redirect'; url: string } }
  ```
  `next`: si la rifa es gratis y `!free_redirect_whatsapp` → redirect `/{code}-boleto?n={primer número}`; si no, según `settings.after_reserve`: `whatsapp` → `waLink(result.seller_phone, tenant.phone_country_code, mensaje)`; `thank_you` → `/{code}-gracias?folio={folio}`; `ticket` → `/{code}-boleto?n={primer número}`. `paymentsUrl` = `https://{host de la request}/pagos`. `reservedAtLabel` = `formatReservedAt(now, settings.reservation_date_timezone)` si no es null. Payload a la RPC incluye `tenant_id`, teléfono normalizado, nombre y apellido en MAYÚSCULAS. Error 40P01/40001 → reintento único con la misma llave. Errores de la RPC → `errorResponse(rpcErrorCode(err))`.

- [ ] **Step 1: Pruebas**
  ```ts
  // aparta [10,11] → 200; result.ok [10,11]; result.total 118; next.kind 'whatsapp';
  //   decodeURIComponent(next.url) contiene '*2 BOLETOS APARTADOS:*' y '*00010*'
  // teléfono '+52 899 123 4567' → 200 y el contacto queda con 8991234567
  // misma idempotencyKey dos veces → mismo result.reservation_id
  // número ya tomado con replace_taken_numbers → result.replaced.length 1 y el mensaje contiene 'reemplazado por'
  // after_reserve 'thank_you' → next = { kind: 'redirect', url: '/T001-gracias?folio=...' }
  // rifa vencida → 409 { error: 'closed', message: 'Esta rifa ya está cerrada.' }
  // body inválido (numbers vacío) → 400
  // raffleId de otro tenant → 404
  ```
- [ ] **Step 2–4:** FAIL → implementar → PASS (`npm run test:db -- api-reserve`).
- [ ] **Step 5: Commit** `feat(api): apartado con mensaje de WhatsApp`

---

### Task 5: API de comprobante

**Files:** Create `lib/api/proofs.ts`, `app/api/proofs/route.ts`, `tests/db/api-proofs.test.ts`.

**Interfaces:**
- Consumes: `attach_proof`, Storage bucket `proofs`, Tasks 1–2.
- Produces: `handleProof(req: Request): Promise<Response>` — `POST multipart/form-data` campos `raffleId`, `phone`, `file` → `200 { proofId }`. Valida tamaño (> 10 MB → 413 `file_too_large`) y tipo (→ 415 `unsupported_type`) **antes** de subir; teléfono → `normalizePhone`; rifa del tenant. Sube a `proofs/<tenant>/<raffle>/<phone>/<uuid>.<ext>` (ext por MIME: jpg/png/webp/pdf); llama `attach_proof`; si la RPC falla, borra el objeto y responde el error mapeado.

- [ ] **Step 1: Pruebas**
  ```ts
  // con apartado previo: JPG pequeño → 200; payment_proofs pending 1; tickets in_review
  // sin apartado → 422 no_reserved_tickets y storage.objects sin objeto nuevo bajo ese prefijo
  // archivo de 11 MB → 413 { error: 'file_too_large' } y sin objeto
  // text/plain → 415
  // teléfono '+52 899 123 4567' → 200
  ```
  (Limpieza: borrar los objetos subidos por la prueba con el service client `storage.from('proofs').remove([...])`.)
- [ ] **Step 2–4:** FAIL → implementar → PASS. **Step 5: Commit** `feat(api): subida de comprobante`

---

### Task 6: Estructura pública y home

**Files:** Create `components/public/{Header,TrustBar,WhatsAppFab,Footer,SplashLoader,CoverCarousel,Faq}.tsx`. Modify `app/(public)/layout.tsx`, `app/(public)/page.tsx`. Test `e2e/home.spec.ts`.

**Interfaces:**
- Consumes: `getTenant`, `getTenantConfig`, `listPublicRaffles`, `getCovers`, `getRotationSellers`, `pickSeller`, `formatPhone`, `waLink`.
- Produces: layout con Header (izq. "MÉTODOS DE PAGO" → `/pagos`; centro logo + insignia ✔ si `show_verified_badge`; der. "SUBE TU PAGO" → `/{rifa más reciente}-verificador`, oculto si no hay rifas o `proof_upload_enabled` false), TrustBar fija abajo ("ÉSTOS SORTEOS SON SEGUROS"), WhatsAppFab (teléfono = `pickSeller(getRotationSellers(tenant, null), now)` o `primary_phone`), Footer (nombre, redes, teléfono formateado con `phone_format`, enlace "Aviso de privacidad"), SplashLoader (cliente; logo girando; se oculta al cargar o a los 3 s). Home: CoverCarousel (scroll-snap CSS, cada portada enlaza a `/{code}-lista` de su rifa), botones "VER DISPONIBLES" (→ lista de la rifa más reciente) y "SUBE TU PAGO", Faq (acordeón `<details>`), sección "CONTÁCTANOS".

- [ ] **Step 1: E2E** (`baseURL http://demo.localhost:3000`):
  ```ts
  await page.goto('/')
  await expect(page.getByRole('link', { name: 'MÉTODOS DE PAGO' })).toHaveAttribute('href', '/pagos')
  await expect(page.getByRole('link', { name: 'VER DISPONIBLES' })).toHaveAttribute('href', /-lista$/)
  await expect(page.getByText('ÉSTOS SORTEOS SON SEGUROS')).toBeVisible()
  await expect(page.getByRole('link', { name: /WhatsApp/ })).toHaveAttribute('href', /api\.whatsapp\.com\/send\?phone=521899000000\d/)
  ```
- [ ] **Step 2–4:** FAIL → implementar → PASS (`npm run e2e -- home`). `npm run build` OK.
- [ ] **Step 5: Commit** `feat(public): estructura del sitio y home`

---

### Task 7: Rutas de rifa, gracias, pagos y páginas simples

**Files:** Create `app/(public)/[slug]/page.tsx`, `components/public/ThankYou.tsx`, `app/(public)/pagos/page.tsx`, `components/public/PaymentAccounts.tsx` (cliente, copiar), `app/(public)/{cerrado,agotados,aviso-privacidad}/page.tsx`, `e2e/routes.spec.ts`.

**Interfaces:**
- Consumes: `slugCandidates`, `getPublicRaffleByCode`, `isRaffleClosed`, `getTenantConfig`, `getPaymentAccounts`, `getRotationSellers`.
- Produces: `[slug]/page.tsx` resuelve el primer candidato existente (alias con `source` solo si `source_aliases_enabled`; si no, solo el literal); ninguno → `notFound()`. `lista` cerrada → `redirect('/cerrado')`. Despacha a componentes de Tasks 8, 10 (`RaffleList`, `Verifier`, `TicketView`) y `ThankYou` (folio de `?folio=`, botón "IR A PAGAR" → `/pagos`, botón "SUBIR COMPROBANTE" → verificador). Pasa `source` a la lista. Pagos: cuentas agrupadas por tipo con etiquetas `card` "Tarjeta", `oxxo` "OXXO", `transfer` "Transferencia", `usa` "Desde Estados Unidos"; botón "Copiar" por número/CLABE; `payment_warning_text`; WhatsApp del vendedor si `show_whatsapp_in_payments` (rotado si `rotate_phones_in_payments`, si no `primary_phone`). `/cerrado` "Esta rifa ya está cerrada", `/agotados` "Boletos agotados", `/aviso-privacidad` = `privacy_notice_html` sanitizado con DOMPurify.

- [ ] **Step 1: E2E**
  ```ts
  // /D001-lista y /d001-lista → muestran 'Rifa demo'
  // /ZZZ-lista → 404 'Página no encontrada'
  // /pagos → texto 'Tarjeta' y botón 'Copiar'
  // /D001-gracias?folio=DEMO123456 → 'DEMO123456' visible
  ```
  (Para la rifa vencida: en `beforeAll` crear con `postgres` una rifa `DCLOSE` del tenant demo con `draw_date` ayer y borrarla en `afterAll`; `/DCLOSE-lista` → URL `/cerrado`.)
- [ ] **Step 2–4:** FAIL → implementar (con placeholders mínimos para lista/verificador/boleto que las Tasks 8 y 10 reemplazan) → PASS.
- [ ] **Step 5: Commit** `feat(public): rutas de rifa, gracias, pagos y páginas simples`

---

### Task 8: Lista de boletos

**Files:** Create `components/public/raffle/{RaffleList,RaffleInfo,PrizeCarousel,PriceTable,PrizeHtml,TicketGrid,NumberSearch,LuckyMachine,SelectionBar}.tsx`, `components/public/raffle/useTakenBitmap.ts`, `components/public/raffle/selection.ts`, `lib/domain/__tests__/selection.test.ts` (o junto a `selection.ts` si se mueve a `lib/domain`), `e2e/lista.spec.ts`.

**Interfaces:**
- Consumes: `/api/raffles/[id]/{bitmap,search,random}`; `bitmapFromBase64`, `isTaken`, `priceFor`, `extraNumbers`, `formatNumber`; `createBrowserSupabase` (Realtime).
- Produces:
  - `selection.ts` (puro): `type Selection = number[]`; `toggle(sel, n, max): Selection`; `addMany(sel, nums, max): Selection` (sin duplicados, respeta `max`); `summary(sel, packages, raffle): { count; total; unitPrice; extras: Record<number, number[]> }` (gratis → total 0; `max` = 1 si `is_free`, si no `max_per_reservation`).
  - `useTakenBitmap(raffleId, sign)` → `{ bits: Uint8Array | null; stale: boolean; refresh(): void }`: fetch inicial; suscripción `channel('raffle:'+id).on('broadcast', { event: 'tickets_changed' }, …)` → `refresh()` con debounce 1 s (el payload no dice si se tomó o liberó); sondeo cada 30 s; `stale` = sin conexión Realtime > 10 s.
  - `RaffleList` (servidor) arma la página en este orden: título, fecha (`draw_date` en es-MX), PrizeCarousel, PriceTable, PrizeHtml (DOMPurify), botón canal WhatsApp (si `whatsapp_channel_url`), "HAZ CLICK ABAJO EN TU NÚMERO DE LA SUERTE", NumberSearch, LuckyMachine, TicketGrid, SelectionBar; selector de signo si `is_sign`.
  - `TicketGrid`: virtualizado por filas (`@tanstack/react-virtual`), columnas = `floor(ancho / (digits*10+20))`; libre blanco, ocupado gris oscuro (oculto si `!show_taken`: virtualiza solo disponibles), seleccionado `bg-brand`. Banner "Lista desactualizada — toca para recargar" si `stale`.
  - `NumberSearch`: modos "Exacto"/"Contiene" → `/search`; resultados clicables.
  - `LuckyMachine`: cantidades 1, 3, 5, 10, 20 y campo libre (1–100) → `/random` → animación de rodillos ~1.2 s → `addMany`; muestra oportunidades si `show_opportunities_in_machine`.
  - `SelectionBar` fija: chips con ✕, oportunidades, `"N BOLETOS POR $X"`, botón **APARTAR** (abre el modal de Task 9; en esta task solo emite `onReserve(selection)`).
- [ ] **Step 1: Pruebas unitarias de `selection.ts`** (toggle agrega/quita; `addMany` respeta max 3 → `[1,2,3]`; summary con paquetes S245 y 17 boletos → total 1003; rifa gratis → total 0 y max 1).
- [ ] **Step 2: E2E**
  ```ts
  // /D001-lista: clic en el boleto '00001' (si libre) → barra muestra '1 BOLETO POR $59'
  // buscador exacto '12345' → aparece el resultado y se puede seleccionar
  // maquinita 5 → barra '5 BOLETOS POR $295'
  // rendimiento: /D100K-lista con CPU ×4 (CDP Emulation.setCPUThrottlingRate) → primer boleto visible < 2000 ms desde goto
  // ocupados: el boleto '000005' de D100K tiene atributo aria-disabled="true"
  ```
- [ ] **Step 3: Verificar Realtime**: script `scripts/check-realtime.ts` (tsx) que se suscribe a `raffle:<id D001>`, aparta un número vía `reserve_tickets` con service role y espera el evento 10 s; imprime `RECIBIDO` o `NO RECIBIDO` (en ese caso dejar documentado en el reporte que la lista se apoya en el sondeo de 30 s; no es bloqueo). Limpia su boleto.
- [ ] **Step 4:** implementar → unit y E2E PASS; `npm run build` OK.
- [ ] **Step 5: Commit** `feat(public): lista de boletos con cuadrícula, buscador y maquinita`

---

### Task 9: Modal de apartado

**Files:** Create `components/public/raffle/ReserveModal.tsx`, `components/public/raffle/ReserveResult.tsx`; modify `RaffleList`/`SelectionBar` para abrirlo. Test `e2e/apartar.spec.ts`.

**Interfaces:**
- Consumes: `/api/contact`, `/api/reserve`, `MX_STATES` (o `allowed_states` si no vacío), `SIGNS`, `normalizePhone`.
- Produces: modal con: teléfono (al tener 10 dígitos normalizados → `/api/contact`; autollena nombre/apellido/estado; si `blocked` muestra el mensaje de bloqueo y deshabilita; si hay `unpaid` los lista: "Tienes N boletos apartados sin pagar"), nombre, apellido, estado (select), signo (si `is_sign`), botón "APARTAR" deshabilitado mientras envía. `idempotencyKey = crypto.randomUUID()` generado al abrir el modal y reutilizado en reintentos hasta cerrarlo. Respuesta → `ReserveResult` con secciones "Apartados", "Reemplazados (alguien más los apartó)", "Rechazados"; luego `next.kind === 'whatsapp'` → botón "ENVIAR POR WHATSAPP" (`<a href>` + `window.location.assign` automático a los 1.5 s) o redirect. Errores → mensaje del servidor. Al cerrar: limpia selección y llama `refresh()` del bitmap.

- [ ] **Step 1: E2E** (teléfono de prueba `8990001234`; `afterEach` borra con `postgres` los boletos/reservas/contacto de ese teléfono en el tenant demo):
  ```ts
  // seleccionar 2 libres → APARTAR → llenar 8990001234, 'Prueba', 'E2E', estado 'TAMAULIPAS' → enviar
  // → 'Apartados' muestra los 2 números; enlace 'ENVIAR POR WHATSAPP' con href que contiene 'api.whatsapp.com/send?phone=52189900000'
  // doble clic en APARTAR → page.waitForRequest cuenta 1 POST /api/reserve
  // reabrir con el mismo teléfono → muestra 'Tienes 2 boletos apartados sin pagar' y nombre autollenado 'PRUEBA'
  // número tomado entre selección y envío (apartarlo con postgres antes de enviar) → sección 'Reemplazados'
  ```
- [ ] **Step 2–4:** FAIL → implementar → PASS. **Step 5: Commit** `feat(public): modal de apartado y envío por WhatsApp`

---

### Task 10: Verificador, comprobante y boleto digital

**Files:** Create `components/public/raffle/{Verifier,TicketCard,ProofUploader,TicketView}.tsx`, `e2e/verificador.spec.ts`.

**Interfaces:**
- Consumes: `/api/tickets`, `/api/proofs`, `browser-image-compression`, `html-to-image`, `getTenantConfig` (unpaid_label, proof_upload_enabled, hide_reservation_date_on_ticket).
- Produces:
  - `Verifier`: campo "Teléfono o número de boleto" → `/api/tickets` (paginación "Ver más" con `next_cursor`); `TicketCard` por boleto: número con `formatNumber`, oportunidades, titular enmascarado, estado con badge: `reserved` → `unpaid_label` (rojo), `in_review` "EN REVISIÓN" (ámbar), `paid` "PAGADO" (verde); `admin_comment` si existe; fecha de apartado salvo `hide_reservation_date_on_ticket`. Si la búsqueda fue por teléfono y hay boletos `reserved` y `proof_upload_enabled` → `ProofUploader`.
  - `ProofUploader`: acepta `image/*,application/pdf`; imágenes → `imageCompression(file, { maxSizeMB: 2, maxWidthOrHeight: 1600, initialQuality: 0.85, fileType: 'image/jpeg', useWebWorker: true })`; envía con `XMLHttpRequest` para barra de progreso; éxito → "Comprobante recibido, lo revisaremos pronto." y recarga la búsqueda; error → mensaje del servidor y botón "Reintentar".
  - `TicketView` (`/{code}-boleto?n=`): `TicketCard` grande con `ticket_prize_image`, nombre de la rifa, número, oportunidades, titular, estado; botón "DESCARGAR BOLETO" → `toPng(nodo)` y descarga `boleto-{code}-{número}.png`.
- [ ] **Step 1: E2E** (mismo teléfono de prueba y limpieza que Task 9; aparta 1 boleto vía `/api/reserve` con `request` de Playwright y header de host demo):
  ```ts
  // /D001-verificador → buscar '8990001234' → tarjeta con 'NO PAGADO' y titular 'PRU*** E2E***'
  // subir e2e/fixtures/comprobante.jpg (≈3 MB, se genera en beforeAll) → 'Comprobante recibido' → estado 'EN REVISIÓN'
  // /D001-boleto?n=<número> → muestra el número y 'EN REVISIÓN'; botón 'DESCARGAR BOLETO' dispara download 'boleto-D001-<número>.png'
  ```
- [ ] **Step 2–4:** FAIL → implementar → PASS; `npm run test:unit`, `npm run test:db`, `npm run e2e` completos; `npm run build` OK.
- [ ] **Step 5: Commit** `feat(public): verificador, comprobante y boleto digital`

---

## Al terminar este plan

- Suites completas en verde; el recorrido apartar → WhatsApp → comprobante → "EN REVISIÓN" funciona en el demo.
- Siguiente: **Plan 3 — Panel** (aprobación de comprobantes completa el ciclo hasta "PAGADO").
