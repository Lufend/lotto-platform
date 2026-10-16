# Plan 5 — Endurecimiento y salida a producción

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cerrar los pendientes de seguridad, rendimiento, pruebas y limpieza acumulados en los Planes 1–4, y dejar la plataforma publicada en producción (Supabase + Vercel) con CI, monitoreo y respaldos.

**Architecture:** Sin cambios de arquitectura. Correcciones puntuales en migraciones nuevas (desde **0024**), en el proxy y en la UI; una carpeta `ops/` con la configuración de CI y verificación; separación de entornos: Supabase **staging** ("raca rifas", el actual) y **producción** (proyecto nuevo).

**Tech Stack:** Next.js 16.4, Supabase, Vercel, GitHub Actions, Vitest, Playwright.

**Spec:** [`docs/superpowers/specs/2026-10-13-plataforma-rifas-design.md`](../specs/2026-10-13-plataforma-rifas-design.md) §7, §8, §9, §10, §13. Fuentes de pendientes: [`plan-1`](2026-10-14-plan-1-pendientes.md), [`plan-2`](2026-10-15-plan-2-pendientes.md), [`plan-3`](2026-10-16-plan-3-pendientes.md) y el de Plan 4 cuando exista. `docs/DEPLOY.md`.

## Global Constraints

- Mismas reglas de los planes anteriores (español MX, migraciones inmutables, `security definer` con chequeos, sin PII en logs, `updateTag` tras escrituras públicas, secretos nunca impresos).
- **Acciones con efectos externos** (crear proyecto de Supabase de producción, proyecto/dominios en Vercel, repositorio en GitHub, SMTP, DNS) las hace o aprueba **el usuario**: las tareas que las requieren tienen pasos marcados **[USUARIO]** y el agente se detiene a pedirlas.
- Ninguna prueba ni script corre contra la base de **producción** salvo la verificación de solo lectura de la Task 9.

## Review Focus

1. **Ráfagas de peticiones al mapa de ocupados o al buscador** (bots) — se limitan por IP sin afectar a un usuario normal que recarga la lista. Prueba en Task 1.
2. **Comprobante subido para un teléfono sin apartados** — se rechaza antes de escribir en Storage. Prueba en Task 1.
3. **Página de rifa inexistente** — HTTP 404 real (no 200). Prueba en Task 3.
4. **Corridas seguidas de toda la suite e2e** — sin 429 ni dependencia del minuto. Prueba en Task 4.
5. **Restauración desde respaldo** — documentada y ensayada en staging. Task 8.

---

### Task 1: Límites y validaciones previas en la API pública

**Files:** `supabase/migrations/0024_public_limits.sql`, `lib/api/{raffle-read,proofs}.ts`, `tests/db/*`, `tests/db/api-*.test.ts`.
- `get_taken_bitmap`, `search_numbers`, `random_available`: límite por IP (`read:ip:<ip>` 120/min; bitmap cuenta 1, search/random 1). Copias exactas con ese único cambio; nueva firma con `p_client_ip text default null` (o wrapper) — los handlers pasan `clientIp(req)`.
- `/api/proofs`: antes de subir a Storage, llamar una RPC nueva `proof_precheck(p_tenant_id, p_raffle_id, p_phone, p_client_ip) → void` (service_role) que valida que el teléfono tiene boletos `reserved` o `in_review` y aplica el límite `proof:phone` — sin escribir en Storage si falla.
- Pruebas: 121 lecturas desde una IP → 429; 10 recargas normales → OK; comprobante sin apartados → 422 y sin objeto en Storage.
- **Commit** `feat(api): límites de lectura y validación previa de comprobantes`

### Task 2: Integridad y comprobantes huérfanos

**Files:** `supabase/migrations/0025_integrity.sql`, pruebas db.
- `close_orphan_proofs` también al **rechazar** y al **reasignar** (copias exactas de `admin_review_proof`/`admin_reassign` con esa llamada).
- FK compuestas para `covers.raffle_id` y `members.seller_id` (con `on delete set null (col)`).
- `payment_proofs.reservation_id` (nullable) guardado por `attach_proof` cuando el contacto tiene una sola reservación abierta; el vendedor ve comprobantes por `reservation_id` si existe (vínculo exacto en vez de heurístico).
- `prize_images`, `ticket_prize_image`, `winner_image`, `logo_url`, covers: solo URLs del propio bucket `public-assets/<tenant>/` (validación en SQL y en Zod).
- Job `purge_orphan_images()` (pg_cron diario): borra objetos de `public-assets/<tenant>/…` de más de 24 h no referenciados por ninguna fila.
- Pruebas por cada punto. **Commit** `feat(db): integridad de comprobantes, imágenes y relaciones`

### Task 3: 404 reales y limpieza de rutas

**Files:** `proxy.ts`, `lib/tenant-resolver.ts`, `app/(public)/[slug]/page.tsx`, `components/public/ThankYou.tsx` (borrar), migración `0026_drop_unused.sql`.
- El proxy conoce los códigos de rifas publicadas del cliente (caché 60 s junto al tenant) y responde **404** a `/{code}-{página}` inexistentes (rewrite a `/not-found` con status 404) y a `/ruleta` cuando no es pública.
- Quitar `/gracias` y `ThankYou`; migración que elimina columnas sin uso tras §13: `raffles.free_redirect_whatsapp`, `tenants.templates`; quitar `after_reserve`/`include_previous_unpaid` de `settings` (migración de datos + esquemas TS/SQL de settings sin esas claves).
- E2E: `/ZZZ-lista` → status 404; `/D001-lista` → 200. **Commit** `fix: 404 reales y limpieza de rutas y columnas sin uso`

### Task 4: Pruebas estables

**Files:** `playwright.config.ts`, `e2e/**`, `tests/db/**`.
- Cada spec e2e usa su propio `x-forwarded-for` (helper `withTestIp(spec)` vía `extraHTTPHeaders`) — se acaba el cubo compartido `reserve:ip:unknown`.
- Todas las pruebas de límite de uso: IP única + bucle hasta el primer 429 (patrón de `api-read`), incluida `lookup_tickets límite 30/min por IP`.
- Arreglar la advertencia de dev "uncached data" de `WhatsAppFab` (mover la lectura dentro de `<Suspense>` o cachearla) y los `AbortError` de `getTenantConfig` (ignorar abortos).
- Selectores frágiles → `data-testid` en tarjetas de indicadores; quitar esperas fijas restantes.
- Criterio: 3 corridas completas seguidas de `npm run e2e` y `npm run test:db` sin fallos. **Commit** `test: suite estable y sin dependencias de tiempo`

### Task 5: Rendimiento

- Seed `D1M` (1 000 000 boletos, 7 dígitos, 70 %, 85 % y 99 % vendidos en tres rifas) solo en staging, con script reversible.
- `random_available`: medir y optimizar entre 70–90 % vendido (más rondas de muestreo adaptativas o una tabla de disponibles por bloques); objetivo < 500 ms.
- Exportación CSV de 100 000 boletos medida de verdad (< 30 s).
- `TicketGrid`: no reasignar 4 MB por refresco (reusar buffer); limitar la altura virtual (paginación por bloques de 100 000) para Firefox.
- Lista de rifas del panel sin N+1 (conteos agrupados en una RPC).
- Reporte con números antes/después. **Commit** `perf: rifas de un millón y exportaciones grandes`

### Task 6: Seguridad de cuentas y panel

- Invitaciones solo con `token_hash` (quitar el flujo implícito `#access_token`); plantilla de correo de Supabase documentada en `docs/DEPLOY.md`.
- Mensajes neutros al invitar (sin revelar si el correo ya existe en la plataforma).
- Recuperación de contraseña: `/admin/recuperar` (envía enlace) → `/admin/aceptar` (mismo flujo con cookie de verificación).
- Cabeceras de seguridad en `next.config.ts`: CSP (scripts propios + Supabase + Vercel), `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`; verificar que no rompen Realtime ni imágenes.
- Revisión `npm audit` y actualización de dependencias con parches.
- Pruebas: e2e de recuperación; prueba de cabeceras. **Commit** `feat(security): invitaciones seguras, recuperación y cabeceras`

### Task 7: Pulido del panel

- Participantes: búsqueda por nombre completo (tokens AND), comodines escapados.
- Boletos: importación en paralelo acotado con reporte por fila; errores de exportación mostrados en pantalla; volver a la última página válida tras liberar.
- Diálogos y pestañas de shadcn: estilos con `data-state` (activo/abierto) en todo el panel; foco tras cerrar el modal de apartado.
- Configuración: errores de FAQ por pregunta; aviso si los ajustes guardados eran inválidos.
- Accesibilidad: pase con axe en sitio público y panel (0 violaciones serias), objetivos táctiles ≥ 44 px en SelectionBar.
- **Commit** `feat(admin): pulido de panel y accesibilidad`

### Task 8: Operación — CI, monitoreo y respaldos

**Files:** `.github/workflows/ci.yml`, `ops/README.md`, `app/api/health/route.ts`.
- CI (GitHub Actions): `lint`, `tsc`, `test:unit`, `build` en cada PR; `test:db` y `e2e` contra **staging** con secretos del repo (manual o en `main`).
- `/api/health`: 200 con versión y conectividad a Supabase (sin datos).
- Monitoreo: Vercel Analytics + alertas de errores (Sentry opcional; si se agrega, sin PII).
- Respaldos: plan Pro de Supabase con PITR o `pg_dump` diario a almacenamiento privado; **ensayo de restauración en staging** documentado paso a paso.
- [USUARIO] crear repositorio en GitHub, agregar secretos de CI.
- **Commit** `ops: CI, salud, monitoreo y respaldos`

### Task 9: Producción

Lista de pasos (el agente prepara todo y se detiene en cada **[USUARIO]**):
1. [USUARIO] Crear proyecto Supabase **producción** (región cercana a México), plan con respaldos.
2. Aplicar migraciones 0001–00NN con `supabase db push` contra producción (sin seed de demo); verificar `privileges.test` en modo solo lectura.
3. [USUARIO] Configurar SMTP propio, Site URL y Redirect URLs; activar pg_cron y Realtime.
4. [USUARIO] Crear proyecto en Vercel conectado al repositorio; variables de entorno de producción (ver `docs/DEPLOY.md`); dominio de plataforma.
5. Crear el superadmin inicial con un script de un solo uso (correo del usuario).
6. [USUARIO] Primer cliente real desde `/super`: dominio y DNS.
7. Verificación final (solo lectura + recorrido manual guiado): invitación a correo real, apartar, subir comprobante, aprobar, rechazar y reenviar, ruleta, ganador, suspensión.
- **Commit** `docs: bitácora de salida a producción`

---

## Al terminar
Plataforma en producción, con CI, respaldos ensayados y la lista de pendientes vacía o con decisiones explícitas para cada punto restante.
