# Plan 4 — Ruleta, ganadores y superadmin

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** (1) Ruleta y ganadores: sorteo auditable entre boletos pagados, registro del ganador (por ruleta o por número de Lotería Nacional) y su publicación en el sitio. (2) Superadmin en el dominio de plataforma: alta de clientes con dominio e invitación al admin, suspender/activar, dominios, métricas globales y una landing de la plataforma.

**Architecture:** Igual que el Plan 3: escrituras = RPCs `security definer` con chequeo de rol que derivan el cliente de la fila; panel con Server Actions y cliente de sesión. El superadmin vive en `app/super/**` y solo responde en `PLATFORM_DOMAIN` (el proxy hoy reescribe la plataforma a `/not-configured`; este plan la enruta). Dominios en Vercel vía su API REST con `VERCEL_API_TOKEN` (si falta, el alta funciona y se avisa que el dominio se agrega a mano).

**Tech Stack:** Next.js 16.4, Supabase, shadcn/ui, Vitest, Playwright.

**Spec:** [`docs/superpowers/specs/2026-10-13-plataforma-rifas-design.md`](../specs/2026-10-13-plataforma-rifas-design.md) §2.1, §3, §4.8 (`roulette_pick`), §6.2 (Ruleta), §6.3 (Ruleta y ganadores, Superadmin), §13. Pendientes: [`2026-10-16-plan-3-pendientes.md`](2026-10-16-plan-3-pendientes.md) (sección Plan 4).

## Global Constraints

- Next.js **16.4**: leer `node_modules/next/dist/docs/` antes de usar APIs de Next; `proxy.ts`; Cache Components activo.
- Español de México en toda la UI. Migraciones nuevas desde **0022** (0001–0021 inmutables). Funciones: `set search_path = public, pg_temp`; `admin_*`/`super_*` = `security definer`, revoke public/anon, grant authenticated, en la lista de `tests/db/privileges.test.ts`; internas sin grants.
- `admin_*`: rol admin/superadmin del cliente de la fila. `super_*`: **solo** superadmin, verificado con el helper nuevo `is_superadmin()` (lee `members` con `tenant_id is null and role='superadmin' and user_id = auth.uid()`). Toda escritura → `audit_log` sin PII.
- El sorteo usa aleatoriedad criptográfica del servidor (`gen_random_bytes` de pgcrypto), nunca del navegador; la animación del navegador solo **muestra** el resultado ya decidido.
- Datos personales en público: titular siempre enmascarado (`mask_name`); nunca teléfono.
- `SUPABASE_SERVICE_ROLE_KEY`, `VERCEL_API_TOKEN` solo servidor. Errores en español, sin texto crudo; logs con `logApiError`.
- Tras escrituras que afectan el sitio: `invalidateTenantPublicData(tenantId)`.
- Commits terminan con línea en blanco + `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Sortear en una rifa sin boletos pagados** — mensaje "No hay boletos pagados para sortear", nada registrado. Prueba en Task 1.
2. **Dos administradores giran la ruleta al mismo tiempo** — cada giro queda registrado con su propio resultado; ninguno se pierde ni se repite el registro. Prueba en Task 1.
3. **Ganador por número de Lotería que no fue vendido** — se permite registrar "Número no vendido" (la regla del original: se vuelve a sortear otra fecha), no inventa titular. Prueba en Task 2.
4. **Alta de un cliente con un dominio ya usado o slug repetido** — error claro, nada creado a medias (tenant, dominio y miembro en una sola transacción). Prueba en Task 5.
5. **Superadmin suspendiendo un cliente** — su sitio muestra "Sitio en mantenimiento" de inmediato (cache del proxy ≤ 60 s documentado) y su panel deja de aceptar escrituras de sus admins. Prueba en Task 6.

---

## Estructura de archivos

```
supabase/migrations/0022_roulette_winners.sql
supabase/migrations/0023_superadmin.sql
lib/admin/actions/roulette.ts, lib/admin/roulette.ts
app/admin/(panel)/ruleta/page.tsx, components/admin/roulette/*
app/(public)/ruleta/page.tsx, components/public/{RouletteWheel,Winners}.tsx
lib/super/{session,vercel,tenants}.ts, lib/super/actions/*.ts
app/super/{layout,page}.tsx, app/super/clientes/{page,nuevo/page,[id]/page}.tsx, app/super/login (reuso de /admin/login)
app/(platform)/page.tsx  (landing en PLATFORM_DOMAIN)
tests/db/{roulette,superadmin}.test.ts, e2e/{admin-roulette,public-winners,super}.spec.ts
```

---

### Task 0: Ajustes de diseño pedidos por el usuario (2026-10-16)

**Decisiones del usuario:** (1) **todo claro**: fondo siempre blanco aunque el dispositivo esté en modo oscuro; encabezado, pie y recuadros que hoy son negros (`#1f1f1f`) pasan a blanco / gris claro, con el color de marca en textos, bordes y botones; (2) botón **"-VER BOLETOS-"** sobre la foto de cada portada (banner), que lleva a `/{code}-lista` de su rifa (si la portada no tiene rifa, a la rifa actual); (3) con **dos o más rifas activas**, el inicio muestra **una tarjeta por rifa** (portada con su botón, título, fecha, "VER BOLETOS" y "SUBE TU PAGO"), lado a lado en escritorio y apiladas en celular; (4) la **cuadrícula de números ocupa todo el ancho de la ventana** en su sección (sale del contenedor de 520 px), con columnas calculadas por el ancho disponible, también en celular.

**Files:** `app/globals.css` (quitar el modo oscuro del sitio público; tokens claros), `components/public/{Header,Footer,TrustBar,CoverCarousel}.tsx`, `app/(public)/page.tsx`, `app/(public)/layout.tsx`, `components/public/raffle/{RaffleInfo,PriceTable,TicketGrid,TicketPicker,SelectionBar}.tsx`, `components/public/PaymentAccounts.tsx` si usa fondos oscuros, e2e afectados (`home`, `lista`, `routes`).

**Interfaces:**
- Contraste: textos sobre blanco usan `text-brand` solo si el contraste del color de marca contra blanco ≥ 3:1 (`contrastWithWhite` de `lib/theme.ts`); si no, `text-neutral-900` con acento de marca en bordes.
- Home: `listPublicRaffles` filtradas por `!isRaffleClosed`; 0 rifas → mensaje actual; 1 rifa → diseño actual (portadas + botones); ≥ 2 → grid de tarjetas (`md:grid-cols-2`, ancho de contenedor ampliado a `max-w-5xl` solo en esa sección).
- `CoverCarousel`: botón superpuesto centrado abajo, estilo píldora blanca con borde/texto de marca, texto exacto `-VER BOLETOS-`, accesible (`<a>`).
- `TicketGrid`: contenedor de ancho completo (`w-screen` relativo con márgenes de 16 px en móvil, máx. 1400 px centrado en escritorio); columnas = `floor(ancho / (digits*10+20))` sin tope artificial; la altura de la sección sigue en ~60vh con scroll virtual; el resto de la página conserva 520 px.
- [ ] **Step 1: E2E/unit:** en modo de color oscuro emulado (`colorScheme: 'dark'`) el `body` tiene fondo blanco; el encabezado no es negro; el banner tiene enlace "-VER BOLETOS-" a `-lista`; con una segunda rifa activa (fixture demo-scoped creada y borrada por id) el inicio muestra 2 tarjetas; a 1280 px la cuadrícula tiene ≥ 10 columnas y a 390 px ≥ 4, y su ancho ≥ 90 % de la ventana.
- [ ] **Step 2–4.** Capturas 390×844 y 1280×800 con `SHOTS=1`. **Step 5: Commit** `feat(public): tema claro, botón en portada, varias rifas y cuadrícula a todo el ancho`

---

### Task 1: Sorteo y ganadores en la base

**Files:** `supabase/migrations/0022_roulette_winners.sql`, `tests/db/roulette.test.ts`, `tests/db/privileges.test.ts`.

**Interfaces:**
- Tabla `roulette_draws (id uuid pk, tenant_id, raffle_id, number int, sign smallint, contact_id uuid null, holder_masked text, created_by uuid, created_at, updated_at)` con FK compuestas al estilo 0015, RLS (SELECT admin/superadmin de su cliente), trigger `set_updated_at`.
- `admin_roulette_spin(p_raffle_id uuid) → jsonb` (admin/superadmin): elige uniformemente un boleto `paid` de la rifa (índice aleatorio = `('x' || encode(gen_random_bytes(8),'hex'))::bit(64)::bigint` módulo el conteo, con `offset`), inserta en `roulette_draws` y devuelve `{ draw_id, number, sign, holder_masked, total_paid }`; sin pagados → `P0001 no_paid_tickets`. Audit `roulette_spin`.
- `admin_set_winner(p_raffle_id uuid, p_number int, p_sign int, p_source text in ('roulette','lottery','manual'), p_image text null) → jsonb`: si el boleto existe y está `paid` → guarda `winner_ticket = formatNumber`, `winner_name = mask_name(nombre) + ' ' + mask_name(apellido)`, `winner_image`; si no existe o no está pagado → `winner_ticket` con el número y `winner_name = 'Número no vendido'` (y devuelve `{ sold: false }`). `p_image` null o `^https://`. Audit `set_winner`.
- `admin_clear_winner(p_raffle_id uuid) → void`.
- `public_roulette_draws(p_raffle_id uuid, p_limit int default 20) → jsonb` (service_role; para la página pública): últimos giros `{ number, sign, holder_masked, created_at }`.
- [ ] **Step 1: Pruebas:** sin pagados → `no_paid_tickets`; con 3 pagados, 300 giros → los 3 aparecen (distribución no degenerada, cada uno ≥ 50); cada giro crea una fila; seller → forbidden; admin de otro cliente → forbidden; `set_winner` con número pagado → nombre enmascarado; con número libre → "Número no vendido"; `clear_winner`; `public_roulette_draws` no expone teléfono ni nombre completo; dos giros concurrentes (dos conexiones) → dos filas.
- [ ] **Step 2–4:** FAIL → migración + `db:push` → PASS. **Step 5: Commit** `feat(db): ruleta y ganadores`

---

### Task 2: Pantalla "Ruleta y ganadores" en el panel

**Files:** `app/admin/(panel)/ruleta/page.tsx`, `components/admin/roulette/*`, `lib/admin/roulette.ts`, `lib/admin/actions/roulette.ts`, `lib/admin/member.ts` (nav: "Ruleta" para admin/superadmin), `e2e/admin-roulette.spec.ts`.

**Interfaces:** selector de rifa (`?rifa=`); botón **GIRAR** → Server Action `spinRoulette(raffleId)` → animación de rueda SVG (~4 s, respeta `prefers-reduced-motion`) que se detiene en el resultado devuelto; tarjeta con número, titular **completo y teléfono** (solo en el panel, leídos con el cliente de sesión bajo RLS) y botón "Registrar como ganador" (`setWinner(source='roulette')`); sección "Ganador por Lotería Nacional": número + signo → busca el boleto → muestra titular o "Número no vendido" → "Registrar"; imagen del ganador (subida con `uploadPublicImage(kind 'winner')` — agregar `'winner'` a los tipos permitidos); historial de giros (tabla). "Quitar ganador" con confirmación.
- [ ] **Step 1: E2E:** con un boleto pagado de prueba (teléfono `8990004141`, limpieza acotada) en la rifa demo: girar → aparece un número pagado → registrar → `/D001-lista` muestra el ganador enmascarado → quitar ganador. Ganador por número libre → "Número no vendido". Seller no ve "Ruleta".
- [ ] **Step 2–4.** **Step 5: Commit** `feat(admin): ruleta y ganadores`

---

### Task 3: Ganadores y ruleta en el sitio público

**Files:** `app/(public)/ruleta/page.tsx`, `components/public/{RouletteWheel,Winners}.tsx`, `components/public/raffle/RaffleInfo.tsx`, `app/(public)/page.tsx`, `lib/public-data.ts` (`listWinners(tenantId)`), `app/api/raffles/[raffleId]/roulette/route.ts`, `e2e/public-winners.spec.ts`.

**Interfaces:**
- Home: sección "GANADORES" (rifas con `winner_ticket`): imagen, rifa, número, titular enmascarado.
- Lista de una rifa con ganador: banner "GANADOR: 0XXXX — JUA*** PÉR***" arriba del título.
- `/ruleta`: solo si `settings.roulette_public` (si no, 404); selector de rifas activas; muestra la rueda y los últimos giros (`GET /api/raffles/[id]/roulette` → `public_roulette_draws`, sondeo cada 5 s y animación al llegar uno nuevo). El público **no** puede girar.
- [ ] **Step 1: E2E:** registrar ganador vía RPC en la prueba → home y lista lo muestran enmascarado; `/ruleta` con `roulette_public=false` → 404; con `true` (activado y restaurado vía panel) muestra el último giro. **Step 2–4.** **Step 5: Commit** `feat(public): ganadores y ruleta pública`

---

### Task 4: Superadmin en la base

**Files:** `supabase/migrations/0023_superadmin.sql`, `tests/db/superadmin.test.ts`, `tests/db/privileges.test.ts`.

**Interfaces:** `is_superadmin() → boolean` (definer, stable; grant authenticated); `super_list_tenants(p_q text, p_status text, p_offset int, p_limit int) → jsonb` (`{ items: [{ id, slug, name, status, domains: [{domain, is_primary, verified_at}], raffles, tickets_paid, tickets_reserved, created_at }], total }`); `super_create_tenant(p_slug text, p_name text, p_domain text, p_brand_color text) → uuid` (slug `^[a-z0-9-]{3,40}$` único, dominio normalizado único, crea tenant con settings por defecto + `tenant_domains` primario sin verificar, todo en una transacción; errores `invalid_input` con DETAIL `slug`/`domain`); `super_set_tenant_status(p_tenant_id, p_status in ('active','suspended'))`; `super_add_domain(p_tenant_id, p_domain)`, `super_remove_domain(p_domain_id)` (no el único dominio), `super_set_primary_domain(p_domain_id)`, `super_mark_domain_verified(p_domain_id, p_verified boolean)`; `super_metrics() → jsonb` (`{ tenants_active, tenants_suspended, raffles_active, tickets_paid, tickets_reserved, proofs_pending, money_confirmed }` sumando `price_for` por reservación como el dashboard); `super_add_member(p_tenant_id, p_user_id, p_role)` (para el alta). Admins de cliente con escrituras: si su cliente está `suspended`, todas las `admin_*` que escriben devuelven `P0001 tenant_suspended` (agregar el chequeo al helper de acceso del panel en una copia exacta del helper con ese único cambio).
- [ ] **Step 1: Pruebas:** no superadmin → forbidden en todas; crear cliente feliz; slug/dominio repetidos → invalid_input sin filas sobrantes; suspender → `admin_mark_paid` del admin de ese cliente → `tenant_suspended`; reactivar → funciona; quitar único dominio → invalid_input; métricas cuentan solo lo esperado.
- [ ] **Step 2–4.** **Step 5: Commit** `feat(db): superadmin`

---

### Task 5: Superadmin — acceso, landing y clientes

**Files:** `proxy.ts` (plataforma: `/super/**` y `/admin/login`-equivalente `/super/login`, landing `/` → `app/(platform)`), `lib/super/{session,tenants,vercel}.ts`, `lib/super/actions/*.ts`, `app/super/**`, `app/(platform)/page.tsx`, `scripts/create-e2e-users.ts` (agrega `E2E_SUPER_EMAIL/PASSWORD`, superadmin), `e2e/super.spec.ts`, `lib/__tests__/vercel.test.ts`.

**Interfaces:**
- Proxy: en `PLATFORM_DOMAIN` no hay `x-tenant-id`; refresca sesión en `/super/**`; `/super/**` sin sesión → `/super/login?next=`. Rutas de cliente (`/admin`, `/[slug]`, `/api/*` públicas) en la plataforma → 404.
- `requireSuperadmin(): Promise<{ userId, email }>` (`is_superadmin()`; si no → `/super/login?e=sin-acceso`).
- Landing (`/`): nombre de la plataforma, qué ofrece, contacto; sin datos de clientes.
- `/super`: métricas globales (tarjetas). `/super/clientes`: tabla (búsqueda, estado, dominios, rifas, vendidos). `/super/clientes/nuevo`: slug, nombre, dominio, color, correo del admin → `super_create_tenant` → `addVercelDomain(domain)` → invitar admin (reusar `decideInvite` de `lib/admin/invite-flow.ts` con `super_add_member`) → pantalla de resultado con pasos pendientes: DNS (registros que devuelve Vercel), Redirect URL de Supabase `https://<dominio>/admin/aceptar`.
- `lib/super/vercel.ts`: `addVercelDomain(domain) → { status: 'added'|'exists'|'skipped'|'error'; verification?: {type, domain, value}[] }`, `getVercelDomain(domain)`, `removeVercelDomain(domain)` vía `fetch` a `https://api.vercel.com/v10/projects/{VERCEL_PROJECT_ID}/domains` (+ `teamId` si `VERCEL_TEAM_ID`); sin token → `skipped`. Unit tests con `fetch` simulado.
- `docs/DEPLOY.md`: agregar `VERCEL_API_TOKEN`, `VERCEL_PROJECT_ID`, `VERCEL_TEAM_ID` y el flujo de alta.
- [ ] **Step 1:** unit de `vercel.ts` (añadir, existente 409, sin token, error); e2e en `panel.localhost:3000` (agregar el host a Playwright): login superadmin → métricas → crear cliente `e2e-<rand>` con dominio `e2e-<rand>.localhost` (Vercel `skipped`) → `http://e2e-<rand>.localhost:3000/` muestra su sitio → limpieza (borrar el tenant por id). Admin normal en `/super` → acceso denegado.
- [ ] **Step 2–4.** **Step 5: Commit** `feat(super): acceso, landing y alta de clientes`

---

### Task 6: Superadmin — detalle de cliente

**Files:** `app/super/clientes/[id]/page.tsx`, `components/super/*`, `lib/super/actions/tenant-detail.ts`, `e2e/super-tenant.spec.ts`.

**Interfaces:** datos del cliente, métricas propias, dominios (agregar → `super_add_domain` + Vercel; verificar → `getVercelDomain` y `super_mark_domain_verified`; principal; quitar → `super_remove_domain` + Vercel), miembros (lista, invitar admin, quitar acceso con el mismo RPC atómico del Plan 3 — `admin_remove_member` acepta superadmin), **Suspender/Activar** con confirmación (`super_set_tenant_status` + `invalidateTenantPublicData` + nota: "el sitio puede tardar hasta 60 s en reflejarlo"), enlace "Abrir sitio" y "Abrir panel".
- [ ] **Step 1: E2E:** sobre un cliente creado en la prueba: agregar dominio → aparece; suspender → su sitio muestra "Sitio en mantenimiento" (esperar ≤ 65 s o limpiar la caché del resolver con una ruta de prueba solo en dev) → su admin no puede marcar pagado (`tenant_suspended` → mensaje "Este sitio está suspendido") → activar. Limpieza por id.
- [ ] **Step 2–4.** **Step 5: Commit** `feat(super): detalle de cliente, dominios y suspensión`

---

### Task 7: Recorrido completo

- [ ] **E2E:** superadmin crea cliente → invita admin (vía `generateLink` en la prueba) → admin acepta, define contraseña → crea rifa → público aparta y sube comprobante → admin aprueba → ruleta entre pagados → registrar ganador → home del cliente muestra ganador → superadmin ve métricas actualizadas. Limpieza total del cliente de prueba.
- [ ] Correr todo: unit, db, e2e, build, lint. **Commit** `test(e2e): ciclo de plataforma`
