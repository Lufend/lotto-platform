# Plan 1 — Decisiones tomadas y pendientes para los planes siguientes

Resultado de la ejecución del Plan 1 (rama `feat/plan-1-fundacion`, 2026-10-14).
Revisión final: **lista para integrar**, sin hallazgos críticos.

## Desviaciones respecto al plan

- Pruebas de BD con Vitest + `postgres` contra Supabase staging en la nube ("raca rifas"), no Supabase local/pgTAP (no hay Docker). Conexión por **Session pooler** (`aws-1-ca-central-1`, IPv4); el host directo es solo IPv6.
- Migraciones: 0001–0014 (no 0001–0006). Las correcciones se agregaron como migraciones nuevas porque las anteriores ya estaban aplicadas. Estado final de cada función = la última migración que la define.
- El tema se inyecta con `<style>:root{…}</style>` en el layout público (el layout raíz es dueño de `<html>`).
- Next.js 16: el interceptor es `proxy.ts`; Cache Components sigue activo (`instant = false` en el layout público).
- `reserve_tickets` exige `tenant_id` en el payload.

## Decisiones (y su costo si fueran incorrectas)

| Decisión | Costo si está mal |
|---|---|
| `price_for` en SQL es la fuente de verdad del total guardado | Diferencia de medio centavo en pantalla con precios raros |
| `random_available` tarda ≈2 s en rifas de 1 M con <1 % disponible | Maquinita lenta en mega-rifas casi agotadas |
| `reserve_tickets` es dueño de los límites de uso; los handlers **no** deben volver a llamar `hit_rate_limit` con las mismas llaves | Intentos inválidos no se cuentan (no dejan datos) |
| Errores 40P01/40001 al apartar se reintentan con la misma `idempotency_key` | Error raro visible al usuario |
| `lookup_tickets` pagina por número (puede pasar de 500 filas con signos) | Páginas más grandes en rifas por signo |
| `attach_proof` puede rescatar apartados vencidos aún no liberados (≤5 min) | Gracia de hasta 5 min |
| Normalizar teléfonos con `+52` es tarea del handler (`normalizePhone`) | La RPC rechaza 12 dígitos si se olvida |
| Hosts de desarrollo (`demo.localhost`, `?tenant=`) solo fuera de producción o con `ALLOW_DEV_TENANT_HOSTS=true` | Hay que poner la variable en previews |

## Pendientes

### Plan 2 — Sitio público
- Resolver la rifa vía `public_raffles` filtrando por el tenant de la petición antes de llamar `get_taken_bitmap` / `search_numbers` / `random_available` (no validan tenant) y pasar `p_sign` en rifas por signo.
- Crear vista/RPC pública de vendedores (misma lista que `pick_seller`: `raffle_sellers` o `in_rotation`, orden `sort_order, id`) para WhatsApp y pagos.
- Confirmar que llegan los broadcasts de Realtime (en staging `realtime.messages` no tiene particiones → hoy es no-op).
- Un reintento idempotente después de la liberación devuelve el "ok" viejo: la UI no debe tomarlo como apartado vigente.
- Página 404 en español; rutas bajo extensiones estáticas (.js/.css/.map) no pasan por el proxy → nunca llamar `getTenant()` ahí.
- `attach_proof`: considerar rechazar segmentos `..` en la ruta.

### Plan 3 — Panel
- Primera migración: `unique(id, tenant_id)` en raffles/contacts/sellers/reservations y FKs compuestas; `check (role <> 'seller' or seller_id is not null)` en members; CHECK de 10 dígitos en teléfonos.
- Prohibir cambiar `is_sign`, `start_from`, `total_tickets` si la rifa ya tiene boletos (rompe exclusividad).
- Separar `reserve_tickets` en núcleo + envoltura con límites, para `admin_manual_reserve` sin límites.
- Un flujo "rechazar comprobante" que regrese boletos a `reserved` debe restaurar `expires_at`.
- Rendimiento de RLS: `auth_role(tenant_id)` se evalúa por fila; vínculo vendedor↔comprobante es heurístico (`payment_proofs` sin `reservation_id`).
- `replace_taken_numbers` como texto `"false"` no se respeta: validar tipos al guardar configuración.

### Plan 4 — Superadmin / dominios
- El resolver acepta dominios sin `verified_at`.
- Re-sembrar borra miembros del tenant demo.
- Dominio de plataforma muestra "Sitio no configurado" hasta que exista la landing.

### Plan 5 — Endurecimiento
- `random_available` puede barrer completo entre ~70–90 % vendido en rifas de 1 M (agregar punto de 80 % al benchmark).
- Bloqueo de fila del rate limit serializa apartados por IP (CGNAT de operadores móviles).
- Caché del resolver: Hosts basura cuestan una consulta y `clear()` borra todo a las 1000 llaves; ~60 s tras suspender un tenant se ve 500 en vez de mantenimiento.
- Advertencia de Turbopack por `/Users/lufend/package-lock.json` (fijar `turbopack.root`).
- Menores de pruebas: cobertura de alias (f/n/v), bitmap no múltiplo de 8, folio con más acentos (À, Ç), etc.
