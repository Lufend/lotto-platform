# Plan 3 — Decisiones tomadas y pendientes

Resultado de la ejecución del Plan 3 (rama `feat/plan-3-panel`, 2026-10-16). Revisión final: lista para integrar tras la ronda de arreglos (7 importantes + 6 menores).
Incluye el cambio de producto del 2026-10-15 (spec §13): sin mensajes de WhatsApp; pago y comprobante en la plataforma; rechazo con motivo y reenvío.

## Antes de producción (obligatorio)
Ver `docs/DEPLOY.md`: SMTP propio en Supabase (las invitaciones no llegan con el remitente integrado), dominios de cada cliente en Redirect URLs (`/admin/aceptar`), variables de entorno, pg_cron. Probar una invitación con un correo real.

## Decisiones (y su costo si fueran incorrectas)

| Decisión | Costo si está mal |
|---|---|
| Funciones del panel `security definer` con chequeo explícito de rol/cliente (en vez de "invoker" del spec) | Su propio chequeo es la única barrera (probado por rol) |
| Reasignar cambia solo el titular del boleto; la reservación conserva comprador/folio/total | Inicio agrupa boletos reasignados bajo la reservación original |
| Dinero del inicio = `price_for` por reservación dividido pagado/pendiente | Puede sobrestimar si una reservación está pagada a medias |
| `America/Guadalajara` no es zona válida; se quitó del selector | Jalisco elige CDMX (mismo horario) |
| Rol sin permiso → `/admin/denegado` sin cerrar sesión | — |
| Panel: apartado manual e importación **nunca** reemplazan números ocupados | El admin elige números libres a mano |
| Sin WhatsApp también en el apartado manual del panel; ajustes solo de mensajes ocultos | — |
| Se conserva el enlace al canal de WhatsApp (es un canal, no un mensaje) | Un enlace más que quitar |
| Comprobantes huérfanos se cierran solos (estado `closed`, pestaña "Cerrados") | — |
| Apartados manuales/importados sin pagar vencen con el plazo de la rifa (se avisa en los diálogos) | Importaciones sin pagar se liberan; haría falta opción "sin vencimiento" |
| Vendedores no ven Participantes | Si se requiere, vista limitada después |
| Definir contraseña en `/admin/aceptar` exige membresía y cookie de verificación de 15 min | El usuario reabre el enlace si tarda |
| Plazo "Tienes N horas" calculado con `reservation_minutes` | Aproximado |
| `bodySizeLimit` de Server Actions en `experimental` (Next 16.4) | La clave puede moverse |
| Guardar rifa y asignar vendedores son dos llamadas | El admin reintenta vendedores |

## Pendientes

### Plan 4 — Ruleta, ganadores, superadmin
- Alta de clientes y dominios (y su registro en Supabase Redirect URLs).
- Cualquier futura RPC que cambie roles debe tomar el mismo candado que `admin_remove_member`.

### Plan 5 — Endurecimiento
- Rechazar un comprobante o reasignar puede dejar otros comprobantes pendientes sin boletos en revisión (huérfanos) — extender `close_orphan_proofs`.
- Exportación CSV de 100k medida solo con 20k (≈6 s); medir con 100k reales.
- Prueba inestable `lookup_tickets límite 30/min por IP` al cruzar minuto (hacer como la de `api-read`: IP única y bucle hasta 429).
- Cubo compartido `reserve:ip:unknown` en e2e (429 en corridas seguidas).
- Advertencia de dev "uncached data" de `WhatsAppFab` en el layout público.
- Imágenes de premio aceptan cualquier URL https (limitar a `public-assets` propio); imágenes subidas sin guardar quedan huérfanas.
- Búsqueda de participantes por nombre completo; comodines; N+1 en conteos de rifas; filas por página vacías tras liberar.
- Importación CSV secuencial y reporte de fallos parciales; exportación con errores descargados como archivo.
- `/gracias` y `ThankYou` ya no se usan; `free_redirect_whatsapp`/`after_reserve` quedan sin uso (columnas).
- Enumeración de correos por mensajes distintos al invitar; flujo implícito de invitación (preferir token_hash/PKCE).
