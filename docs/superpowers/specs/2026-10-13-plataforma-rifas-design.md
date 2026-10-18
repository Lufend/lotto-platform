# Plataforma de rifas multi-cliente — Documento de diseño

- **Fecha:** 2026-10-13
- **Estado:** Aprobado en conversación; pendiente revisión escrita
- **Referencia:** [`docs/analisis-lotto-digital.md`](../../analisis-lotto-digital.md) (ingeniería inversa del sistema Lotto Digital)

> **Nota (actualizado 2026-10-17):** este diseño es anterior al cambio de producto de §13 (sin mensajes de
> WhatsApp). En el Plan 5 (`docs/superpowers/plans/2026-10-16-plan-5-endurecimiento-y-produccion.md`, migración
> `0028_drop_unused.sql`) se quitaron la página `-gracias`, las plantillas (`tenants.templates`,
> `lib/domain/templates.ts`), `raffles.free_redirect_whatsapp` y las claves `after_reserve` e
> `include_previous_unpaid` de `tenants.settings`. Abajo aparecen tachadas o marcadas como retiradas; lo vigente
> es §13 y el código. Los límites públicos vigentes están en §7.4.

---

## 1. Objetivo y contexto

Construir una plataforma propia de rifas en línea equivalente a la de Lotto Digital,
**vendible a varios clientes**. Cada cliente (tenant) tiene su dominio, su marca, sus
rifas y su panel de administración, todo servido por **un solo despliegue y una sola
base de datos**.

**Criterios de éxito**

1. Un cliente nuevo queda operando (dominio + marca + primera rifa) en menos de
   30 minutos, sin desplegar código.
2. Es imposible que dos participantes queden con el mismo boleto.
3. La lista de una rifa de 100 000 boletos abre en < 2 s en un celular gama media.
4. El flujo apartar → WhatsApp → subir comprobante → aprobar → boleto pagado funciona
   de punta a punta.
5. Ningún usuario puede leer o modificar datos de otro cliente (verificado por pruebas).

**Requisitos definidos por el usuario**

| Decisión | Valor |
|---|---|
| Modelo | Multi-cliente (SaaS) |
| Arquitectura | Opción A: un despliegue, una base, aislamiento por `tenant_id` + RLS |
| Stack | Next.js (App Router) + Supabase + Vercel |
| Roles | Superadmin, Admin (por cliente), Vendedor |
| Incluido en v1 | Sitio público completo, panel, oportunidades, rifas por signo, ruleta, maquinita |
| Fuera de v1 | Pixeles de marketing, pago con tarjeta (el esquema los contempla) |

**No-objetivos de v1:** pagos en línea, pixeles/CAPI, app móvil nativa, facturación
a clientes, multi-idioma (solo español MX), multi-moneda (MXN por defecto, campo
`currency` existe).

---

## 2. Arquitectura

```
                   ┌──────────────────────────── Vercel ────────────────────────────┐
 rifasx.com ──┐    │  Next.js (App Router)                                          │
 sorteosy.mx ─┼──▶ │  middleware.ts: Host → tenant (cache 60 s)                     │
 panel.app ───┘    │  ├─ app/(public)/…      sitio público (RSC + client islands)   │
                   │  ├─ app/admin/…         panel del cliente                      │
                   │  ├─ app/super/…         superadmin (solo dominio de plataforma)│
                   │  └─ app/api/…           route handlers (subida, dominios)      │
                   └───────────────┬────────────────────────────────────────────────┘
                                   │ supabase-js (anon / sesión / service role)
                   ┌───────────────▼──────────── Supabase ──────────────────────────┐
                   │ Postgres: tablas + RLS + funciones RPC (security definer)      │
                   │ Auth: email+password, invitaciones                             │
                   │ Storage: bucket público `public-assets`, privado `proofs`      │
                   │ Realtime: canal por rifa (broadcast de cambios de boletos)     │
                   │ pg_cron: liberar apartados vencidos cada 5 min                 │
                   └────────────────────────────────────────────────────────────────┘
```

### 2.1 Resolución del tenant

- `middleware.ts` lee `Host`, normaliza (`www.` fuera, minúsculas) y busca en
  `tenant_domains`. Resultado cacheado 60 s en memoria del edge.
- Inyecta `x-tenant-id` en la request; los server components lo leen vía `headers()`.
- Host desconocido → página "Sitio no configurado". Tenant `suspended` → página
  "Sitio en mantenimiento".
- El dominio de plataforma (`PLATFORM_DOMAIN` env) sirve `/super` y una landing.
- Desarrollo local: `?tenant=<slug>` o `<slug>.localhost:3000`.

### 2.2 Estructura del proyecto

```
lotto-platform/
├─ app/
│  ├─ (public)/            layout con tema del tenant
│  │  ├─ page.tsx                    /
│  │  ├─ pagos/page.tsx              /pagos
│  │  ├─ ruleta/page.tsx
│  │  ├─ cerrado/ agotados/ aviso-privacidad/
│  │  └─ [slug]/page.tsx             /{rifa}-lista|-verificador|-boleto (`-gracias` retirada, §13)
│  ├─ admin/               panel del cliente (requiere sesión)
│  ├─ super/               superadmin
│  └─ api/                 upload-proof, domains, export-csv
├─ lib/
│  ├─ domain/              lógica pura (sin IO) — 100 % probada
│  │  ├─ pricing.ts        precio por paquetes
│  │  ├─ opportunities.ts  números extra (direct/inverse/mixed)
│  │  ├─ rotation.ts       vendedor por minuto
│  │  ├─ bitmap.ts         codificar/decodificar ocupados
│  │  ├─ slugs.ts          parseo de /{rifa}-{página} y alias de origen
│  │  └─ phone.ts          formatos y lada
│  ├─ supabase/            clientes (server, browser, service)
│  └─ tenant.ts            getTenant() desde headers
├─ components/
│  ├─ public/              Header, TrustBar, WhatsAppFab, TicketGrid, LuckyMachine…
│  └─ admin/
├─ supabase/
│  ├─ migrations/          SQL versionado
│  ├─ seed.sql             tenant demo + rifa 60 000
│  └─ tests/               pgTAP
└─ e2e/                    Playwright
```

---

## 3. Modelo de datos

Todas las tablas de negocio tienen `tenant_id uuid not null references tenants`.
Timestamps `created_at`, `updated_at` en todas.

### 3.1 Tablas

**tenants**
| Columna | Tipo | Notas |
|---|---|---|
| id | uuid pk | |
| slug | text unique | |
| status | text | `active` \| `suspended` |
| name | text | nombre público (pageName) |
| logo_url | text | |
| brand_color | text | hex, ej. `#CB3C35` |
| invert_color | bool | texto oscuro sobre color claro |
| phone_country_code | text | default `52` |
| primary_phone | text | 10 dígitos |
| facebook_id, instagram_id, whatsapp_channel_url | text | |
| payment_warning_text | text | |
| faq | jsonb | `[{q, a}]` |
| privacy_notice_html | text | |
| allowed_states | text[] | estados de MX; vacío = todos |
| settings | jsonb | flags tipados (§3.2) |
| marketing | jsonb | reservado v2: pixel IDs |

**tenant_domains** — `id, tenant_id, domain unique, is_primary, verified_at`.

**members** — `user_id (auth.users), tenant_id (null para superadmin), role`
(`superadmin`|`admin`|`seller`), `seller_id` (si role=seller). PK `(user_id, tenant_id)`.

**sellers** — `id, tenant_id, name, phone, in_rotation bool, sort_order`.

**covers** — `id, tenant_id, image_url, raffle_id null, sort_order`.

**payment_accounts** — `id, tenant_id, type (card|oxxo|transfer|usa), bank, number,
holder_name, clabe, account, address, note, sort_order, active`.

**raffles**
| Columna | Tipo | Notas |
|---|---|---|
| id | uuid pk | |
| code | text | ej. `S245`; unique `(tenant_id, lower(code))` |
| name, title | text | nombre corto / título largo |
| total_tickets | int | 1 … 1 000 000 |
| digits | int | ancho con ceros; ≥ `length(start_from+total-1)` |
| start_from | int | default 1 (permite boleto 0) |
| draw_date | timestamptz | |
| date_mode | text | `DATE` \| `SOLD_OUT` |
| is_active | bool | |
| is_ready_for_sale | bool | false = oculta del sitio |
| opportunity_type | text | `direct` \| `inverse` \| `mixed` |
| opportunity_offsets | int[] | `numberOfGifts` |
| is_sign | bool | rifa por signo zodiacal |
| is_free | bool | boletos gratis |
| reservation_minutes | int null | null = no vence |
| show_taken | bool | mostrar ocupados (showSelected) |
| max_per_reservation | int | default 500 |
| prize_images | text[] | |
| ticket_prize_image | text | |
| prize_html | text | datesContentHtml, sanitizado |
| reserved_ticket_message | text | |
| extra_message | text | |
| reminder_1, reminder_2 | text | |
| winner_name, winner_ticket, winner_image | text | |
| currency | text | default `MXN` |

**raffle_price_packages** — `raffle_id, qty int > 0, total numeric(12,2)`; unique
`(raffle_id, qty)`.

**raffle_sellers** — `raffle_id, seller_id` (vendedores en rotación para esa rifa;
vacío = todos los `in_rotation` del tenant).

**contacts** — `id, tenant_id, phone (10 dígitos), name, last_name, state, blocked
bool`; unique `(tenant_id, phone)`.

**reservations** — un apartado (grupo de boletos de un envío):
`id, tenant_id, raffle_id, contact_id, seller_id, folio text, source text
(t|f|n|v|null), sign int null, idempotency_key uuid unique, total numeric,
created_at, expires_at null`.

**tickets** — **solo números no disponibles** (fila ausente = disponible):
| Columna | Tipo | Notas |
|---|---|---|
| raffle_id | uuid | |
| number | int | |
| sign | int | 0 si la rifa no es por signo; 1–12 si lo es |
| tenant_id | uuid | |
| reservation_id | uuid | |
| contact_id | uuid | |
| seller_id | uuid null | |
| status | text | `reserved` \| `in_review` \| `paid` |
| extra_numbers | int[] | oportunidades calculadas al apartar |
| admin_comment | text | visible en verificador |
| paid_at | timestamptz | |

PK `(raffle_id, sign, number)` → **garantía de exclusividad**. Índices:
`(tenant_id, contact_id)`, `(raffle_id, status)`, `(seller_id)`.

> **Oportunidades:** los `extra_numbers` se guardan como dato informativo del boleto
> (igual que el original). No se reservan como filas: el sistema asume, como el
> original, que el rango vendible es `total_tickets` y las oportunidades caen fuera
> de él (p. ej. 60 000 emisiones + offset 60 000).

**released_tickets** — historial: misma forma que `tickets` + `released_at,
released_by (user|null=automático), reason`.

**payment_proofs** — `id, tenant_id, raffle_id, contact_id, storage_path, status
(pending|approved|rejected), reject_reason, reviewed_by, reviewed_at`.

**audit_log** — `id, tenant_id, user_id, action, entity, entity_id, data jsonb,
created_at`.

**rate_limits** — `key text, window_start timestamptz, count int` (pk `key,
window_start`).

### 3.2 `tenants.settings` (sustituye `m1…m25`)

| Clave | Tipo | Original | Default |
|---|---|---|---|
| show_verified_badge | bool | m1 | true |
| rotate_phones_in_payments | bool | m2 | true |
| phone_format | `north`\|`center` | m3 | `north` |
| show_whatsapp_in_payments | bool | m4 | true |
| show_folio | bool | m5 | false |
| reservation_date_timezone | text\|null | m11 | null |
| unpaid_label | text | m12 | `NO PAGADO` |
| proof_upload_enabled | bool | m18 | true |
| hide_reservation_date_on_ticket | bool | m20 | false |
| source_aliases_enabled | bool | m21 | false |
| show_opportunities_in_machine | bool | m24 | false |
| roulette_public | bool | — | false |
| replace_taken_numbers | bool | — (comportamiento original) | true |

Validado con un esquema Zod compartido entre panel y servidor.

---

## 4. Funciones de base de datos (API pública)

El rol `anon` **no tiene** `insert/update/delete` en ninguna tabla. Lee solo vistas
públicas (`public_tenant`, `public_raffles`, `public_payment_accounts`,
`public_covers`, `public_price_packages`) filtradas por `tenant_id`. Toda escritura
pública pasa por estas funciones `security definer` con `search_path` fijo:

### 4.1 `get_taken_bitmap(p_raffle_id uuid, p_sign int default 0) → bytea`
Bitmap de `total_tickets` bits: bit `i` = 1 si `start_from + i` está tomado.
60 000 boletos = 7.5 KB. El cliente lo decodifica en `bitmap.ts`.

### 4.2 `search_numbers(p_raffle_id, p_mode 'exact'|'contains', p_query text, p_sign int default 0, p_limit int default 200) → int[]`
Devuelve números **disponibles** que cumplen. `exact` rellena con ceros a `digits`.

### 4.3 `random_available(p_raffle_id, p_count int, p_sign int default 0) → int[]`
Muestreo aleatorio de disponibles (máx 1000). Implementación: muestrear candidatos con
`generate_series` + `random()` excluyendo `tickets`; reintenta hasta completar o agotar.

### 4.4 `lookup_contact(p_tenant_id, p_phone) → {exists, name, last_name, state, blocked, unpaid: [{number, sign}]}`
Si el contacto existe devuelve nombre/apellido **completos solo para autollenar**
el formulario de quien escribió ese teléfono (mismo comportamiento que el original) y
sus boletos `reserved` no pagados en rifas activas. Rate-limited (§7.4).

### 4.5 `reserve_tickets(p_payload jsonb) → jsonb`
Entrada:
```json
{ "raffle_id": "…", "phone": "8991234567", "name": "JUAN", "last_name": "PÉREZ",
  "state": "TAMAULIPAS", "numbers": [123, 4567], "sign": null,
  "source": "f", "idempotency_key": "uuid" }
```
Algoritmo (una transacción):
1. Si existe `reservations.idempotency_key` → devolver el mismo resultado guardado.
2. Validar: rifa del tenant, `is_active`, `is_ready_for_sale`, no vencida
   (`date_mode='DATE' and draw_date < now()` → error `closed`), números en rango,
   sin duplicados, `count ≤ max_per_reservation`, estado permitido, signo 1–12 si
   `is_sign`, contacto no bloqueado (`blocked` → error `blocked`), rate limit.
3. Upsert `contacts` (actualiza nombre/estado).
4. Elegir vendedor: `rotation.pickSeller(sellers, now())` replicado en SQL
   (§5.3), guardar `seller_id`.
5. Insertar `reservations` (folio = 4 letras del nombre + 6 dígitos aleatorios,
   como el original; `expires_at = now() + reservation_minutes`).
6. `insert into tickets … on conflict do nothing returning number` → `ok`.
7. Para los no insertados: si `settings.replace_taken_numbers`, tomar
   `random_available` y reintentar inserción (hasta 3 rondas) → `replaced
   [{original, replacement}]`; los restantes → `rejected`.
8. Calcular `extra_numbers` por boleto (§5.2) y total por paquetes (§5.1) sobre
   `ok + replaced`; guardar en `reservations.total`.
9. `pg_notify`/Realtime broadcast `raffle:{id}` con números cambiados.
10. Si `ok + replaced` está vacío → borrar la reserva, devolver `rejected` total.

Salida:
```json
{ "reservation_id": "…", "folio": "JUAN123456",
  "ok": [123], "replaced": [{"original": 4567, "replacement": 891}],
  "rejected": [], "extra_numbers": {"123": [60123]},
  "total": 118.00, "currency": "MXN",
  "seller_phone": "8990000001", "previous_unpaid": [{"number": 55}] }
```
Errores tipados: `closed`, `blocked`, `invalid_input`, `rate_limited`,
`not_found`.

### 4.6 `lookup_tickets(p_tenant_id, p_raffle_id, p_query text) → jsonb`
`p_query` de 10 dígitos = teléfono; si no, número de boleto. Devuelve boletos con
`number, sign, status, extra_numbers, admin_comment, reserved_at, paid_at` y titular
**enmascarado** (`JUA*** PÉR***`). Paginado (máx 500 por llamada, cursor).

### 4.7 Subida de comprobante (route handler `POST /api/proofs`)
1. Valida tenant, rifa, teléfono con boletos `reserved` en esa rifa, rate limit.
2. Archivo: `image/jpeg|png|webp|application/pdf`, ≤ 10 MB (el cliente comprime
   imágenes a ≤ 2 MB, 1600 px, JPG 0.85 con `browser-image-compression`).
3. Sube con service role a `proofs/{tenant}/{raffle}/{phone}/{uuid}.jpg`.
4. Inserta `payment_proofs (pending)` y pasa los boletos `reserved` de ese contacto
   en esa rifa a `in_review` (ya no vencen). Todo en una RPC `attach_proof` para
   que, si falla, no quede comprobante huérfano (si la RPC falla se borra el objeto).

### 4.8 Funciones de panel (`security invoker`, protegidas por RLS + chequeo de rol)
`admin_mark_paid(ticket_ids[])`, `admin_release(ticket_ids[], reason)`,
`admin_reassign(ticket_ids[], contact_phone)`, `admin_comment(ticket_ids[], text)`,
`admin_manual_reserve(payload)` (reutiliza `reserve_tickets` sin rate limit),
`admin_review_proof(proof_id, approve bool, reason, ticket_ids[] null)`,
`roulette_pick(raffle_id) → ticket` (aleatorio entre `paid`).
Todas escriben `audit_log`.

### 4.9 Job `release_expired()` — pg_cron cada 5 min
Mueve a `released_tickets` (reason `expired`) los `tickets` con `status='reserved'`
cuya `reservation.expires_at < now()`. `in_review` y `paid` nunca se liberan solos.
Emite broadcast por rifa afectada.

---

## 5. Lógica de dominio (`lib/domain`, TypeScript puro)

Replica exacta del comportamiento observado; cada función tiene su gemela SQL
cuando el servidor la necesita (precio, oportunidades, rotación) y una prueba que
compara ambas sobre los mismos casos.

### 5.1 Precio por paquetes — `priceFor(packages, qty)`
1. Normalizar: por cada `qty` quedarse con el `total` menor.
2. Ordenar paquetes de mayor a menor `qty`.
3. `restante = qty`; por cada paquete con `p.qty ≤ restante`: `n = floor(restante /
   p.qty)`, `total += n·p.total`, `restante -= n·p.qty`.
4. Si queda `restante`: usar paquete de 1; si no existe, el unitario del paquete más
   chico.
5. Redondear a 2 decimales; `unitPrice = total / qty`.
Rifa `is_free` → total 0.

Caso de prueba (rifa S245 del análisis, $59 c/u con paquetes 15→885, 20→1180 …):
`priceFor(17) = 885 + 2·59 = 1003`.

### 5.2 Oportunidades — `extraNumbers(number, offsets, type, digits)`
Port 1:1 de la función `wa()` del bundle original (líneas 1588-1640 del código
embellecido), incluidos los tres modos y el relleno con ceros. Las pruebas usan
tablas de casos generadas ejecutando la función original extraída en aislamiento.

### 5.3 Rotación — `pickSeller(sellers, date)`
Igual que el original: 60 ranuras; ranura `i` → `sellers[i mod n]`; ranura activa =
minuto actual (`date.getMinutes()`) en la zona del tenant. Con 0 vendedores usa
`primary_phone`.

### 5.4 Alias de URL — `parseSlug(path)`
`/{code}-lista`, `/{code}-verificador`, `/{code}-boleto` (`-gracias` se retiró en el Plan 5, §13).
Alias de origen (si `source_aliases_enabled`): primera letra del código + `t|f|n|v`
+ resto (`St245-lista` → code `S245`, source `t`), más el alias `Ss245-lista` del
original. Búsqueda de `code` sin distinguir mayúsculas.

### 5.5 ~~Plantillas — `renderTemplate(tpl, ctx)`~~ (retirado)
Retirado con el cambio de producto (§13): no se envían mensajes de WhatsApp de apartado ni de pago, así que
ya no existen `tenants.templates`, `renderTemplate` ni la opción `include_previous_unpaid` (Plan 5,
`0028_drop_unused.sql`).

### 5.6 Bitmap — `decodeBitmap(bytes, total)` → `Uint8Array` de estados.

---

## 6. Interfaz

### 6.1 Tema
`app/(public)/layout.tsx` inyecta CSS variables desde el tenant:
`--brand`, `--brand-contrast` (blanco u oscuro según `invert_color`),
`--brand-soft`. Tipografía Poppins (como el original). Mobile-first; ancho máx
contenido 520 px en desktop para conservar la sensación de app.

### 6.2 Componentes públicos
- **SplashLoader:** logo del tenant con giro; desaparece al cargar fuentes + logo +
  primera portada (máx 3 s).
- **Header fijo:** "MÉTODOS DE PAGO" → `/pagos` · logo + insignia verificada ·
  "SUBE TU PAGO" → verificador de la rifa más reciente.
- **TrustBar** inferior fija y **WhatsAppFab** (teléfono rotado).
- **CoverCarousel**, **PriceTable**, **PrizeHtml** (HTML sanitizado con DOMPurify).
- **TicketGrid:** virtualizado (`@tanstack/react-virtual`), celdas de ancho fijo
  según `digits`; estados: libre (blanco), ocupado (oscuro), seleccionado (color de
  marca). Suscripción Realtime a `raffle:{id}`: aplica cambios al bitmap en memoria;
  si la conexión cae >10 s muestra banner "Lista desactualizada — toca para recargar".
- **NumberSearch:** modo exacto/contiene → `search_numbers`.
- **LuckyMachine:** selector de cantidad (1, 3, 5, 10, 20, personalizado) →
  `random_available` → animación de rodillos ~1.2 s → agrega a selección.
- **SelectionBar** flotante: chips de números (quitar con ✕), oportunidades
  (si aplica), total por paquetes, botón **APARTAR**.
- **ReserveModal:** teléfono → `lookup_contact` al llegar a 10 dígitos; nombre,
  apellido, estado (select de `allowed_states`), signo; muestra no pagados previos;
  botón deshabilitado mientras envía; resultado con secciones Apartados /
  Reemplazados / Rechazados; luego pagar y subir comprobante en la misma pantalla (§13; `after_reserve` retirado).
- **Verifier:** búsqueda, tarjetas de boleto con badge de estado, comentario del
  admin, **ProofUploader** (compresión, barra de progreso, reintento).
- **TicketCard** (`-boleto`): exportable a PNG con `html-to-image`.
- **Roulette:** rueda SVG animada; resultado viene de `roulette_pick`
  (solo si `roulette_public`, si no la página da 404).

### 6.3 Panel
Next.js + shadcn/ui + TanStack Table. Navegación: Inicio · Rifas · Boletos ·
Comprobantes · Participantes · Configuración · Ruleta y ganadores · (Superadmin).
Pantallas:

- **Inicio:** KPIs por rifa (vendidos, apartados, libres, $ confirmado, $ pendiente,
  comprobantes pendientes, apartados por vendedor y por origen, cuenta regresiva).
- **Rifas:** lista + editor por pestañas (General, Premio, Precios, Oportunidades,
  Opciones) con vista previa de precio y de oportunidades.
- **Boletos:** tabla paginada en servidor; filtros estado/vendedor/origen; acciones
  masivas; apartado manual; import/export CSV.
- **Comprobantes:** cola con imagen (URL firmada 10 min) + boletos del contacto +
  total esperado; Aprobar / Rechazar con motivo (el botón "WhatsApp: pago confirmado" se retiró, §13).
- **Participantes:** historial por teléfono; bloquear.
- **Configuración:** marca, redes, portadas, cuentas, vendedores, flags, FAQ, aviso de privacidad, estados
  (las plantillas se retiraron, §13).
- **Superadmin:** clientes, alta (tenant + dominio vía API de Vercel + invitación al
  admin), suspender, métricas globales.

---

## 7. Seguridad

### 7.1 RLS
Función `auth_role(tenant_id) → role|null` (lee `members`). Políticas:
- superadmin: todo.
- admin: `tenant_id` donde es admin.
- seller: `select/update` solo filas con `seller_id = su seller_id` en `tickets`,
  `reservations`, `payment_proofs`; `select` de `contacts` vinculados a esas filas.
- anon: sin acceso a tablas; solo vistas públicas y RPCs públicas.

### 7.2 Datos personales
Lista pública = solo bitmap. Verificador = titular enmascarado. Teléfonos de
contactos nunca se devuelven en respuestas públicas (excepto el propio que se
escribió). Comprobantes en bucket privado, solo URLs firmadas desde el panel.

### 7.3 Entrada
Validación Zod en cliente y servidor; las RPC revalidan todo. HTML de premio y
aviso de privacidad sanitizados al guardar y al renderizar.

### 7.4 Rate limiting (tabla `rate_limits`, ventana fija)
| Acción | Límite |
|---|---|
| `reserve_tickets` por IP | 10/min |
| `reserve_tickets` por teléfono | 5/min |
| `lookup_contact` / `lookup_tickets` por IP | 30/min |
| subida de comprobante por teléfono (`proof:phone`) | 5/10 min |
| subida de comprobante por IP (`proof:ip`, pre-chequeo) | 20/10 min |
| sondeo: bitmap y giros públicos de la ruleta, por IP y rifa (`read:poll`) | 600/min |
| búsqueda y azar por IP (`read:ip`) | 120/min |

Los límites de lectura y del pre-chequeo de comprobantes son del Plan 5 (`0026_public_limits.sql`,
`0032_public_limits_por_rifa.sql`, `0033_proof_precheck_boolean.sql`). Ante un 429 el cliente del sondeo reintenta
con espera exponencial y jitter y muestra "Actualizando… reintentando".
La IP llega a las RPC desde el route handler (`x-forwarded-for` de Vercel); las
RPC públicas se invocan solo desde route handlers con service role, no directo desde
el navegador, para que la IP sea confiable.

### 7.5 Secretos
`SUPABASE_SERVICE_ROLE_KEY`, `VERCEL_API_TOKEN` solo en el servidor.

---

## 8. Manejo de errores

| Situación | Comportamiento |
|---|---|
| Número tomado entre selección y envío | Reemplazo automático o rechazado; resumen en modal |
| Reintento de red al apartar | `idempotency_key` devuelve el mismo resultado |
| Rifa cerrada/vencida | Error `closed`; UI muestra mensaje y redirige a `/cerrado` |
| Contacto bloqueado | Error `blocked`: "No es posible apartar con este número, contáctanos" |
| Rate limit | "Demasiados intentos, espera un minuto" |
| Subida fallida | Reintento manual; nada se liga si la RPC falla |
| Realtime caído | Banner de lista desactualizada |
| Host desconocido / tenant suspendido | Páginas dedicadas |
| Error inesperado | `error.tsx` con botón reintentar; log en consola de Vercel |

Todos los mensajes al usuario en español, accionables.

---

## 9. Pruebas

- **Unitarias (Vitest)** sobre `lib/domain`: precios (incl. caso S245), oportunidades
  (tablas generadas con la función original), rotación, slugs/alias, bitmap, formatos de teléfono.
- **Base de datos (pgTAP vía `supabase test db`)**:
  - concurrencia: 50 llamadas paralelas a `reserve_tickets` por el mismo número →
    exactamente 1 `ok`;
  - reemplazo y rechazo;
  - idempotencia;
  - `release_expired` libera solo `reserved` vencidos;
  - RLS: admin de tenant A no lee B; seller solo lo suyo; anon no escribe.
- **E2E (Playwright)** contra Supabase local + seed: apartar → enlace WhatsApp
  correcto → subir comprobante → aprobar en panel → boleto "PAGADO" en verificador;
  alta de tenant por superadmin; rifa vencida redirige.
- **Rendimiento:** Playwright con CPU throttling ×4 en rifa de 100 000 → lista
  interactiva < 2 s.

---

## 10. Despliegue y operación

- Supabase: proyectos `staging` y `production`; migraciones en
  `supabase/migrations`, aplicadas con `supabase db push`.
- Vercel: un proyecto; `main` → producción, PRs → previews contra staging.
- Dominios de clientes: agregados por la API de Vercel desde el superadmin;
  `tenant_domains.verified_at` se llena cuando Vercel confirma DNS.
- Seed: tenant `demo` (dominio `demo.localhost`), rifa `D001` de 60 000 boletos con
  paquetes estilo S245, 3 vendedores, 2 cuentas de pago.
- Backups: los diarios de Supabase (plan Pro) + export CSV por rifa desde el panel.

---

## 11. Fases de entrega

1. **Fundación:** proyecto, esquema, RLS, seed, resolución de tenant, tema.
2. **Dominio puro:** `lib/domain` con pruebas.
3. **Sitio público:** home, lista (grid + búsqueda + maquinita + selección),
   apartado + WhatsApp, verificador + comprobante, boleto, pagos, páginas simples.
4. **Panel:** login/roles, rifas, boletos, comprobantes, participantes,
   configuración, inicio con KPIs.
5. **Ruleta, ganadores y superadmin** (alta de clientes y dominios).
6. **Endurecimiento:** rate limits, E2E, rendimiento, despliegue.

---

## 12. Riesgos y decisiones abiertas

- **Legal:** rifas con fines de lucro en México requieren permiso de SEGOB; la
  plataforma no lo gestiona. Cada cliente es responsable (texto en aviso legal).
- **Volumen de rifas de 1 000 000 boletos:** bitmap de 125 KB, aceptable;
  `random_available` y `search_numbers` probados a esa escala en fase 6.
- **Dependencia de WhatsApp:** el flujo de cierre de venta ocurre fuera de la
  plataforma, igual que el original; los datos del apartado ya quedan guardados
  antes de abrir WhatsApp.


---

## 13. Cambio de producto (2026-10-15): pago por plataforma, sin mensajes de WhatsApp

- Ya no se envían mensajes de WhatsApp de apartado ni de pago confirmado (se retiran plantillas `reservation`/`payment_confirmed` del panel; la opción `after_reserve` queda sin uso; en el Plan 5 se quitaron del todo, junto con `-gracias`, `tenants.templates`, `free_redirect_whatsapp` e `include_previous_unpaid`).
- Tras apartar, el cliente ve en la misma pantalla sus boletos, el total, las cuentas de pago y el formulario para subir su comprobante.
- El equipo aprueba o **rechaza con motivo**; el motivo se muestra al cliente en el verificador con el cargador para reenviar.
- Tras un rechazo los boletos quedan apartados **sin límite** de tiempo (solo el administrador los libera). El plazo inicial de apartado aplica mientras no exista comprobante.
- Se conservan el botón flotante de WhatsApp y el enlace "¿Dudas? Escríbenos" solo para preguntas.
