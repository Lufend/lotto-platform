# Plan 2 — Decisiones tomadas y pendientes

Resultado de la ejecución del Plan 2 (rama `feat/plan-2-sitio-publico`, 2026-10-15).
Revisión final: lista para integrar tras la ronda de arreglos (8 importantes + 6 menores corregidos).

## Desviaciones respecto al plan/spec

- **Comprobantes: máximo 4 MB** (no 10 MB). Vercel rechaza cuerpos > 4.5 MB antes del handler. Imágenes se comprimen a ≤ 2 MB; PDFs > 4 MB se rechazan con mensaje en español.
- `/api/contact` y `/api/tickets` son **POST con JSON** (sin teléfonos en URLs/logs). `?q=` del verificador solo precarga números de boleto, no teléfonos.
- El proxy corre en todas las rutas salvo `_next/static`, `_next/image` y `favicon.ico`.
- El verificador muestra Apartado/En revisión/Pagado; "Liberado" no existe (los boletos liberados desaparecen); el mensaje vacío lo explica.
- `/ruleta` queda para el Plan 4.

## Decisiones (y su costo si fueran incorrectas)

| Decisión | Costo si está mal |
|---|---|
| Apartado sin ningún boleto → `200 { result, next: null }`; la UI muestra "Rechazados" | — |
| `EXTRAMESSAGE` desde `raffles.extra_message`; `CPHONE` con `phone_format` | Diferencias de texto en el mensaje |
| "Primer número" del boleto/redirect = el menor apartado | Se muestra otro boleto primero |
| Rifa "actual" en header/inicio = primera no cerrada | — |
| Soft 404 (HTTP 200 + noindex) y redirección a `/cerrado` en cliente, por streaming | SEO/monitoreo ven 200 |
| Sin JS el sitio no se ve (streaming de Next 16); el splash se oculta por CSS si falla la hidratación | Sitio inusable sin JS |
| Pruebas de BD en serie (`fileParallelism: false`) por el pool de Supabase | Suite más lenta (~2 min) |

## Pendientes

### Plan 3 — Panel
- Validar zonas horarias al guardar settings (usar `Object.hasOwn`; claves como `constructor` hoy pasan y harían fallar la fecha).
- `tenantSettingsSchema` convierte zonas inválidas en `null` al leer; al escribir desde el panel debe dar error de validación.
- Validar `whatsapp_channel_url`, `facebook_id`, `instagram_id` y colores de marca (contraste de `text-brand` sobre blanco con colores claros).
- Foco tras cerrar el modal de apartado; tipo `ReserveNext` duplicado; validación nativa del navegador no localizada.

### Plan 5 — Endurecimiento
- Límite por IP en bitmap/búsqueda/azar; comprobantes: chequeo barato antes de subir a Storage.
- 404 reales (proxy) en lugar de soft 404.
- `random_available` en mega-rifas 70–90 % vendidas; buffer de 4 MB por refresco en 1 M boletos sin ocupados; altura virtual cerca del límite de Firefox.
- Advertencia de dev "uncached data during prerendering" de `WhatsAppFab`; `AbortError` de `getTenantConfig` en logs de dev.
- Verificar en un preview de Vercel que `isomorphic-dompurify` (jsdom) carga en `/aviso-privacidad` y en `prize_html`.
- Descarga PNG del boleto requiere CORS en el host de la imagen del premio (`crossOrigin` puede ocultar la imagen).
- Nunca se enruta a `/agotados`.
- Pruebas faltantes: "VER MÁS", "REINTENTAR", `admin_comment`, `hide_reservation_date_on_ticket`, `TypeError` de la maquinita, portadas/FAQ.
