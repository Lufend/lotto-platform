# Plan 4 — Decisiones tomadas y pendientes

Resultado de la ejecución del Plan 4 (rama `feat/plan-4`, 2026-10-16): cambios de diseño del usuario (tema claro, botón "-VER BOLETOS-", una tarjeta por rifa, cuadrícula a todo el ancho), ruleta y ganadores, superadmin (plataforma, alta de clientes, dominios, suspensión) y recorrido e2e completo. Revisión final: lista tras una ronda de arreglos (5 obligatorios + 2 extras).

Migraciones aplicadas en staging: `0022_roulette_winners`, `0023_roulette_fixes`, `0024_superadmin`, `0025` (`super_get_tenant`). **El Plan 5 empieza en 0026** (sus números del documento se desplazan).

## Decisiones (y su costo si fueran incorrectas)

| Decisión | Costo si está mal |
|---|---|
| Texto de marca solo si contraste con blanco ≥ 3 (`brandReadableOnWhite`, `--brand-text`) | Cambiar umbral |
| Correcciones de la ruleta en migración nueva (0023) porque 0022 ya estaba aplicada | Solo numeración |
| `admin_set_winner` valida número/signo contra la rifa y nunca trunca el número | — |
| `/ruleta` no pública = 404 "suave" (200) como el resto del sitio | Estado HTTP; Plan 5 Task 3 |
| Suspensión: el proxy cierra sitio y panel; SQL bloquea escrituras `admin_*`; acciones con service role revisan suspensión en la app; superadmin exento | — |
| La caché del resolvedor (60 s) no se limpia desde acciones; aviso "puede tardar hasta 60 s" | Hasta 60 s de retraso |
| `requireMember` toma el cliente del encabezado `x-tenant-id` que pone el proxy (el del cliente se borra) | Confusión de cliente si alguna ruta saltara el proxy (verificado que no) |
| Landing de la plataforma en `app/(platform)/plataforma`, reescrita desde `/` | — |
| `PLATFORM_NAME` (por defecto "Rifas en Línea") y `PLATFORM_CONTACT_EMAIL` por variables de entorno; requieren redeploy | **Confirmar nombre y contacto** |
| Registro DNS sugerido: el genérico de Vercel | Revisar en el primer cliente real |
| `super_add_member` solo rol admin | Agregar vendedores desde el panel del cliente |

## Pendientes

### Antes del primer cliente real (Plan 5 Task 9)
- ~~Agregar también la variante `www.` del dominio en Vercel~~ (Plan 5 Task 7b: se agrega sola para dominios raíz).
- Registrar `https://<dominio>/admin/aceptar` en Redirect URLs de Supabase por cada cliente. (Sigue pendiente: paso [USUARIO] documentado en `docs/DEPLOY.md` §2.4.)

### Plan 5 — pruebas (Task 4)
> Resuelto en Plan 5 Task 4 (detalle en su reporte). Única salvedad: el giro con animación corre (sin movimiento
> reducido) pero no se afirma que la animación ocurra.
- ~~Datos de demo compartidos entre specs: carrera de la ruleta con boletos pagados de otras specs; `admin-settings` lee `brand_color`/`invert_color` antes del candado `demo-theme`; fixture DMULTI vivo durante toda la corrida; cliente `postgres` al cargar el módulo en `home.spec`.~~
- ~~Aserciones condicionales del titular al girar; prueba del giro con animación (solo se prueba con movimiento reducido).~~
- ~~Recorrido completo inserta la membresía por SQL (no por `super_add_member`/UI).~~
- ~~Ayudantes e2e duplicados (sql/servicio); prueba "activo" de suspensión no demuestra que escribir funcione; pruebas de ruleta para superadmin y de otro cliente; `verifyDomain`/`setPrimaryDomain` sin pruebas.~~

### Plan 5 — API y rutas
- ~~`GET /api/raffles/[id]/roulette` sin caché ni límite por IP (Task 1).~~ Resuelto: límite en `0026_public_limits.sql`; desde la revisión final, cubeta de sondeo por IP y rifa (600/min, `0032_public_limits_por_rifa.sql`) con reintento exponencial y jitter en el cliente.
- ~~En el dominio de plataforma, rutas con punto (`/x.png`) responden 200 "no encontrado" (Task 3).~~ Resuelto en Task 3: 404 real salvo `PUBLIC_FILES`; `/_vercel/*` (Analytics) queda fuera del matcher del proxy (revisión final).
- Páginas del panel de un cliente recién suspendido fallan durante la ventana de 60 s.

### Plan 5 — pulido (Task 7)
> Resuelto en Plan 5 Task 7b (`0031_pulido.sql`), salvo "imagen del ganador solo al volver a registrar" e
> "imágenes subidas sin usar" (ver `purge-orphan-images`, Task 2). Detalle en el reporte de la Task 7b.
- La ruleta pública importa el componente del panel (mover a carpeta compartida); repetición del giro anterior si se borra el último.
- Un solo indicador de carga para GIRAR y Registrar; mensaje de `invalid_input` igual para girar/quitar.
- "(contacto eliminado)" cuando falla la lectura del titular; imagen del ganador solo al volver a registrar; imágenes subidas sin usar.
- `verifyDomain` puede desmarcar un dominio verificado; botón rojo en "Activar"; login de superadmin falla si `is_superadmin` da error.
- Sin prueba del botón "-VER BOLETOS-" con una sola rifa; enlace de portada puede apuntar a rifa cerrada; CTA del encabezado vs inicio cuando solo hay rifas cerradas.
- `super_add_domain` no asigna principal si el cliente tiene dominios pero ninguno principal (inalcanzable desde la app).
- Giro: conteo y desplazamiento sin candado (mensaje engañoso si se libera un boleto a la vez; reintentar funciona).
