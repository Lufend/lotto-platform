# Despliegue a producción

Guía para publicar la plataforma de rifas (Next.js 16 en Vercel + Supabase). Sigue los pasos en orden y
termina con la lista de verificación manual del final. **Nunca** copies valores de secretos en
documentos, tickets ni chats.

**Primera salida a producción:** sigue la bitácora `docs/GO-LIVE.md` (lista ordenada con los pasos del
usuario, los comandos de verificación `npm run prod:preflight` / `prod:superadmin` y la reversión); esta guía
es la referencia de cada ajuste.

## 1. Variables de entorno en Vercel

Configúralas en *Project → Settings → Environment Variables* (entorno **Production**; repite en
Preview si usas despliegues de vista previa con su propio proyecto de Supabase).

| Variable | Dónde se usa | Notas |
| --- | --- | --- |
| `SUPABASE_URL` | Servidor (`lib/env.ts`, `lib/supabase/*`, `proxy.ts`) | URL del proyecto: `https://<ref>.supabase.co`. |
| `SUPABASE_ANON_KEY` | Servidor (cliente de sesión y lecturas públicas) | Clave pública (anon / publishable). |
| `SUPABASE_SERVICE_ROLE_KEY` | Solo servidor (resolución de cliente por dominio, Storage, invitaciones) | **Secreta.** Nunca con prefijo `NEXT_PUBLIC_`. |
| `NEXT_PUBLIC_SUPABASE_URL` | Navegador (`lib/supabase/browser.ts`: Realtime) y CSP (`next.config.ts`, al compilar) | Mismo valor que `SUPABASE_URL`. Debe existir **al compilar**: la CSP permite ese origen (https + wss); sin ella cae a `*.supabase.co`. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Navegador | Mismo valor que `SUPABASE_ANON_KEY`. |
| `PLATFORM_DOMAIN` | `proxy.ts` | Dominio propio de la plataforma (p. ej. `plataforma.mx`); los demás hosts se resuelven como dominios de clientes. |
| `ALLOW_DEV_TENANT_HOSTS` | `lib/tenant.ts` | **No la definas en producción.** Solo para pruebas E2E contra `next start` (habilita `<slug>.localhost` y `?tenant=`). |
| `VERCEL_API_TOKEN` | Solo servidor (`lib/super/vercel.ts`: alta de dominios desde `/super`) | **Secreta.** Token de Vercel (*Account Settings → Tokens*) con acceso al proyecto. Sin ella, el alta de clientes no toca Vercel (resultado `skipped`) y el dominio se agrega a mano. |
| `VERCEL_PROJECT_ID` | Solo servidor (`lib/super/vercel.ts`) | Id del proyecto (`prj_…`, *Project → Settings → General*). Obligatoria si hay `VERCEL_API_TOKEN`. |
| `VERCEL_TEAM_ID` | Solo servidor (`lib/super/vercel.ts`) | Opcional: id del equipo (`team_…`) si el proyecto es de un equipo; se manda como `?teamId=`. |
| `PLATFORM_NAME` | Landing y `/super` (`lib/platform.ts`) | Opcional: nombre visible de la plataforma (por defecto "Rifas en Línea"). |
| `PLATFORM_CONTACT_EMAIL` | Landing (`lib/platform.ts`) | Opcional: correo de contacto que muestra la landing. |

Solo para desarrollo y pruebas (no van en Vercel): `SUPABASE_DB_URL` (pooler de sesión, migraciones,
seed y pruebas de BD), `E2E_*_EMAIL` / `E2E_*_PASSWORD` (usuarios de Playwright: admin, seller,
outsider y super; los crea `npm run e2e:users`) y
`DOTENV_CONFIG_PATH` (lo fija `npm run test:db`). `NODE_ENV` lo define Vercel (`production`), igual que
`VERCEL_ENV` (`production` activa Vercel Analytics / Speed Insights, `lib/monitoring.ts`; Preview no) y `VERCEL_GIT_COMMIT_SHA` (versión
que reporta `/api/health`); no se configuran a mano.

**IP del visitante** (`clientIp` en `lib/request.ts`, límites por IP): se toma el **primer** valor de
`X-Forwarded-For` (o `X-Real-IP`) y se confía en él sin más. En Vercel es correcto: su borde reescribe ese header
con la IP real del cliente. **Es un requisito del despliegue, no un detalle**: todos los límites por IP
(apartar, verificador, lectura pública, comprobantes) dependen de que el borde sobrescriba el header. Si la app
se sirviera detrás de otro proxy/CDN o expuesta directo, un visitante podría falsificar el header y esquivar
los límites por IP (o agotar los de otra IP): habría que tomar la IP del proxy de confianza antes de cambiar de
plataforma.

**Límites públicos por IP** (tabla `rate_limits`, ventana fija; ver spec §7.4): apartar 10/min; verificador y
búsqueda de contacto 30/min; búsqueda y azar de números (`read:ip`) 120/min; sondeo del mapa de ocupados y de
la ruleta pública (`read:poll`, **por IP y rifa**) 600/min; pre-chequeo de comprobante (`proof:ip`) 20 cada
10 min, además de 5 cada 10 min por teléfono. El sondeo tiene más margen porque muchos espectadores comparten
IP (CGNAT de los operadores móviles, Wi-Fi de un evento); ante un 429 el navegador espera con backoff
exponencial y jitter y muestra "Actualizando… reintentando".

**Operación** (CI, `/api/health`, monitoreo, respaldos y restauración): ver `ops/README.md`.

Referencia de nombres: `.env.example`. Para revisar que no falte ninguna:
`grep -rn "process.env" app lib components proxy.ts`.

**Cabeceras de seguridad** (`lib/security-headers.ts`, aplicadas en `next.config.ts` a todas las rutas): CSP,
`X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` y
`X-Content-Type-Options: nosniff`. La CSP no usa nonce (Cache Components / prerender parcial no lo admiten),
así que `script-src` lleva `'unsafe-inline'`; los orígenes permitidos son la app, Supabase (https/wss),
Vercel Analytics (`va.vercel-scripts.com`, por si se activa) y el script exacto que importa el worker de
compresión de comprobantes (jsDelivr, `browser-image-compression@2.0.2`; si se actualiza ese paquete, cambia
la URL en `lib/security-headers.ts`). Cualquier script, iframe o servicio externo nuevo debe agregarse ahí.

## 2. Supabase

### 2.1 Migraciones

```bash
npm run prod:db-push   # lee .env.prod-ops (no se versiona); ver docs/GO-LIVE.md Fase 2
```

`prod:db-push` comprueba que `SUPABASE_DB_URL` y `PROD_DB_URL` sean del proyecto `PROD_REF` (nunca staging) y
después corre `npm run db:push` (`npx supabase db push --db-url "$SUPABASE_DB_URL"`). No uses `db:push` directo
contra producción.

Aplica `supabase/migrations/0001…` en orden. Las migraciones aplicadas no se editan: cada cambio va en
un archivo nuevo con el siguiente número.

**Código y esquema van juntos.** `0028_drop_unused.sql` borra `raffles.free_redirect_whatsapp` y
`tenants.templates`; el código anterior al Plan 5 (`main` en `3365a6c`) todavía los usa, así que **ese `main` no
debe correr contra una BD de staging con 0028 o posterior** (guardar rifa o marca fallaría), y el código del
Plan 5 en adelante **no debe correr contra una BD con versión anterior a 0028** (le faltan funciones y columnas;
en la práctica, aplica todas las migraciones hasta la última antes de desplegar). Staging ya está en la última
migración: no despliegues ahí una rama vieja; fusiona `feat/plan-5` a `main` cuanto antes.
Excepción tolerada: el handler de `/api/proofs` funciona antes y después de `0033_proof_precheck_boolean.sql`
(acepta el `void` anterior y el `boolean` nuevo), así que puede desplegarse antes o junto con esa migración; el
código anterior con 0033 aplicada dejaría pasar a Storage subidas sin boletos (attach_proof las rechaza, pero
el archivo queda huérfano), por eso no se aplica 0033 sin desplegar el código.

### 2.2 Extensiones y trabajos programados

- **pg_cron** debe estar habilitado (*Database → Extensions → pg_cron*) **antes** de aplicar
  `0012_jobs.sql`. Programa:
  - `release-expired` cada 5 min: libera apartados vencidos (y desde 0021 cierra comprobantes
    pendientes que se quedaron sin boletos en revisión).
  - `purge-rate-limits` diario.
- Verifica con `select jobname, schedule, active from cron.job;`.
- **Realtime** debe estar activo (mapa de boletos en vivo); el canal usa `realtime.send`.

### 2.3 Storage

La migración `0012_jobs.sql` crea los buckets (verifícalos en *Storage*):

- `proofs` — **privado**, 10 MB, JPG/PNG/WEBP/PDF. Comprobantes de pago; el panel los ve con URLs firmadas de 10 min.
- `public-assets` — **público**. Logos, portadas e imágenes de premios (`<tenant_id>/<tipo>/<uuid>.<ext>`, ≤ 4 MB).

Desde `0027_integrity.sql` las RPC del panel solo guardan imágenes (logo, portadas, premio, boleto, ganador)
con URL `…/storage/v1/object/public/public-assets/<tenant_id>/…` del propio cliente; el panel además exige el
host de `NEXT_PUBLIC_SUPABASE_URL` (debe ser **exactamente** el mismo valor que `SUPABASE_URL`, o las
subidas no se podrán guardar). Las filas existentes no se modifican.

Desde `0031_pulido.sql` solo se validan las imágenes que **cambian**: una URL ya guardada (antigua o de otro
proyecto) se puede reenviar tal cual al volver a guardar una rifa o la marca; una imagen nueva sí debe ser del
bucket propio. **Cambiar `NEXT_PUBLIC_SUPABASE_URL` (o mover el proyecto de Supabase) invalida las URLs de
imagen guardadas**: siguen apuntando al host anterior, dejan de verse si ese host desaparece y el panel ya no
las considera propias (se pueden conservar, pero no volver a elegir). Tras un cambio así, vuelve a subir logo,
portadas e imágenes de premio/boleto/ganador desde el panel.

#### Imágenes huérfanas (limpieza diaria) — **[USUARIO]**

Las imágenes subidas que nunca se guardaron (o que se reemplazaron) quedan en el bucket. `0027` crea
`orphan_public_images(p_tenant_id, p_limit)` (solo service_role), que **lista** los objetos
`public-assets/<tenant_id>/…` de un cliente existente, de más de 24 h y sin referencia en ninguna fila
(logo, portadas, imágenes del premio y del boleto, ganador, HTML del premio y aviso de privacidad). El
borrado **no puede** hacerse con SQL (borrar filas de `storage.objects` no borra el archivo y Supabase lo
bloquea con `storage.protect_delete`): lo hace `scripts/purge-orphan-images.ts` con la API de Storage.

```bash
# Revisar primero (dry run, no borra nada):
DOTENV_CONFIG_PATH=.env.prod-ops npx tsx scripts/purge-orphan-images.ts
# Borrar (opcional: --tenant <uuid> para un solo cliente, --limit <n> por corrida, máximo 10 000):
DOTENV_CONFIG_PATH=.env.prod-ops npx tsx scripts/purge-orphan-images.ts --apply
```

Programación diaria (no se activa sola; decide tú dónde corre): por ejemplo un workflow de GitHub Actions
con `schedule: - cron: '30 9 * * *'` que ejecute el comando con `--apply` y los secretos `SUPABASE_URL` y
`SUPABASE_SERVICE_ROLE_KEY` del repositorio. No se usa `pg_cron` porque desde SQL no se puede borrar el
archivo. Antes de programarlo en un entorno, corre el dry run y revisa la lista.

### 2.4 Auth (invitaciones y recuperación de contraseña)

1. **SMTP propio obligatorio** (*Authentication → Emails → SMTP Settings*). El remitente integrado de
   Supabase solo entrega a los correos del equipo del proyecto y tiene un límite muy bajo por hora: con
   él las invitaciones y los enlaces de recuperación **no llegan**. Usa un proveedor (Resend, SES,
   Postmark, SendGrid…) con un dominio verificado (SPF/DKIM).
2. **Site URL**: el dominio principal de la plataforma o del primer cliente (`https://…`).
3. **Redirect URLs**: agrega los destinos de aceptación de **cada** dominio de cliente y de la plataforma:
   `https://<cada-dominio>/admin/aceptar` (o un comodín como `https://*.midominio.mx/admin/aceptar`) y
   `https://<PLATFORM_DOMAIN>/super/aceptar` (recuperación del superadmin).
   Si falta, `{{ .RedirectTo }}` vale la Site URL y el enlace no se puede completar.
4. **Plantillas de correo — [USUARIO]** (*Authentication → Emails → Templates*). Las predeterminadas mandan
   `{{ .ConfirmationURL }}`, que usa el flujo implícito (`#access_token`); **la app ya no lo acepta**: los
   enlaces deben llevar `token_hash` y `type`. Abrir el enlace (GET) **no** lo consume (los escáneres de
   correo lo abren antes que la persona): muestra un botón "Continuar" cuyo envío (POST) verifica el enlace
   con `verifyOtp` en el servidor y deja la cookie de 15 min para definir la contraseña. `{{ .RedirectTo }}` es el `redirectTo` que
   manda la app (`https://<dominio>/admin/aceptar` o `https://<PLATFORM_DOMAIN>/super/aceptar`, sin query),
   así que el mismo texto sirve para todos los clientes. Hasta cambiarlas, las invitaciones y
   recuperaciones reales de ese proyecto no funcionan (el enlace muestra "El enlace no es válido").

   **Invite user** — asunto: `Te invitaron al panel`; cuerpo:

   ```html
   <h2>Te invitaron al panel</h2>
   <p>Abre este enlace para definir tu contraseña y entrar:</p>
   <p><a href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=invite">Aceptar la invitación</a></p>
   <p>Si no esperabas esta invitación, ignora este correo.</p>
   ```

   **Reset password** — asunto: `Recupera tu contraseña`; cuerpo:

   ```html
   <h2>Recupera tu contraseña</h2>
   <p>Abre este enlace para definir una nueva contraseña:</p>
   <p><a href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=recovery">Definir nueva contraseña</a></p>
   <p>Si no lo pediste, ignora este correo; tu contraseña no cambia.</p>
   ```

   Al abrir el enlace, la app da 15 min (cookie `invite_verified`) para definir la contraseña.
5. Recomendado: *Email OTP Expiration* de 24 h para invitaciones.
6. Recuperación: `/admin/recuperar` (enlace "¿Olvidaste tu contraseña?" del login) y `/super/recuperar`
   responden siempre el mismo aviso. Solo envían si el correo es de un miembro (administrador/vendedor) de
   ese cliente o, en la plataforma, de un superadmin. Límite propio con `hit_rate_limit`: 10 solicitudes
   por IP cada 15 min y 3 por correo cada hora (llaves `recover:ip:` / `recover:email:` con HMAC; sin
   correos ni IP en claro), además del límite de correos de Supabase Auth.
7. Invitaciones: el resultado de "Invitar" es el mismo para un correo nuevo, una cuenta existente o pendiente
   (no revela si el correo ya tiene cuenta en la plataforma). Una cuenta existente recibe el acceso sin correo.

### 2.5 Seed

`npm run db:seed` crea el cliente **demo** (`demo.localhost`, rifas D001 y D100K, vendedores y cuentas
de prueba). **Solo para entornos de demostración o pruebas; nunca en producción.**

## 3. Plataforma y alta de clientes

### 3.1 Dominio de plataforma y superadmin

`PLATFORM_DOMAIN` sirve la landing (`/`) y el área de superadmin (`/super`, login en `/super/login`).
Ahí no existen las rutas de cliente (`/admin`, páginas de rifa, `/api/*`): responden 404. En los
dominios de cliente, `/super` responde 404.

Agrega `PLATFORM_DOMAIN` en *Project → Settings → Domains* de Vercel como cualquier otro dominio.
El superadmin es una membresía global (`members.role = 'superadmin'` con `tenant_id` nulo). El primero
se crea con `npm run prod:superadmin -- --email <correo>` (invita al correo o da la membresía a una cuenta
existente; ver `docs/GO-LIVE.md` Fase 5). Alternativa manual por SQL, con un usuario que ya existe en Supabase Auth:

```sql
insert into members (user_id, tenant_id, role)
select id, null, 'superadmin' from auth.users where lower(email) = lower('<correo>');
```

### 3.2 Alta de un cliente (desde `/super/clientes/nuevo`)

1. Captura nombre, identificador (`slug`), dominio, color (opcional) y el correo del primer
   administrador. Al guardar, la plataforma:
   - crea el cliente y su dominio principal (sin verificar) con `super_create_tenant`;
   - agrega el dominio al proyecto de Vercel (`POST /v10/projects/{VERCEL_PROJECT_ID}/domains`) y, si es un
     dominio raíz (`cliente.mx`), también `www.cliente.mx` con redirección 308 al dominio raíz (la app trata
     `www.` como el mismo cliente). Sin `VERCEL_API_TOKEN` este paso se omite y se indica en el resultado;
   - invita al administrador (correo con enlace a `https://<dominio>/admin/aceptar?token_hash=…&type=invite`,
     plantilla del paso 2.4.4). Si el correo ya tiene una cuenta activa, solo recibe el acceso, sin correo;
     el mensaje del resultado es el mismo en ambos casos. El correo de un superadmin no se agrega ("Ese correo
     no se puede agregar como usuario de este panel"): ya entra a todos los paneles.
2. La pantalla de resultado lista los **pasos pendientes**:
   - **DNS**: el registro para apuntar el dominio (CNAME a `cname.vercel-dns.com` para un subdominio, A
     `76.76.21.21` para el dominio raíz, más CNAME `www` → `cname.vercel-dns.com` para su variante `www.`) y,
     si Vercel lo pide, el registro TXT de verificación. Espera
     el certificado en *Project → Settings → Domains*.
   - **Supabase Auth**: agrega `https://<dominio>/admin/aceptar` a las Redirect URLs (paso 2.4.3). Sin
     ella el enlace de la invitación vuelve a la Site URL. Si la invitación salió antes de agregarla,
     reenvíala desde el panel del cliente cuando esté lista.
3. El proxy resuelve el cliente por el header Host con una caché de 60 s (también para "no
   encontrado"). Si alguien abrió el dominio antes del alta, puede tardar ese tiempo en responder.

### 3.3 Detalle de cliente (`/super/clientes/<id>`)

- **Dominios**: agregar (también en Vercel; si es un dominio raíz como `cliente.mx`, también agrega
  `www.cliente.mx` en Vercel con redirección 308 al dominio raíz y muestra su registro DNS: CNAME `www` →
  `cname.vercel-dns.com`), *Verificar* (consulta Vercel y guarda solo si ya está verificado; un "aún no
  verificado" de Vercel nunca desmarca un dominio ya verificado; muestra los registros DNS pendientes),
  *Hacer principal* y *Quitar* (también de Vercel, con su variante `www.`). No se puede quitar el dominio principal ni el único: primero marca otro como principal.
- **Usuarios**: invitar administradores (mismo flujo que el alta) y quitar acceso. Los vendedores se
  dan de alta desde el panel del cliente.
- **Suspender / Activar** (con confirmación): el proxy cierra **todo** el sitio del cliente, panel
  `/admin` incluido: cualquier ruta muestra "Sitio en mantenimiento" (tampoco se puede leer el panel, y
  el enlace "Abrir panel" del superadmin lleva a esa página). Además, en SQL las RPC de escritura del
  panel rechazan cambios ("Este sitio está suspendido"); eso solo se nota mientras el proxy aún tiene
  en caché el estado anterior. Por la caché de 60 s del proxy, suspender o activar puede tardar hasta
  60 s en verse en cada servidor.
- Solo en desarrollo, `POST /__dev/tenant-cache` (hosts locales) vacía esa caché; en producción no
  existe.

Sin acceso a `/super` (p. ej. antes de crear el superadmin), el alta manual sigue funcionando: inserta
`tenants`, `tenant_domains` (`domain` en minúsculas y sin puerto, `is_primary = true`) y `members`
(`role = 'admin'`) por SQL y haz los mismos pasos de Vercel, DNS y Redirect URL.

## 4. Lista de verificación manual después de cada despliegue

- [ ] `curl -i https://<PLATFORM_DOMAIN>/api/health` → `200` con `"db":"ok"` y `version` = commit desplegado.
- [ ] `https://<dominio>/` carga la portada del cliente (logo, rifas) y `/admin` pide iniciar sesión.
- [ ] `ALLOW_DEV_TENANT_HOSTS` **no** existe en Production.
- [ ] `https://<PLATFORM_DOMAIN>/` muestra la landing y `/super` pide iniciar sesión; `/admin` ahí da 404.
- [ ] Iniciar sesión como administrador y ver *Inicio* solo con rifas de ese cliente.
- [ ] **Invitar a un correo real** (bandeja externa al equipo de Supabase) desde *Configuración → Usuarios*:
      el correo llega, el enlace abre `https://<dominio>/admin/aceptar?token_hash=…&type=invite`, se define la
      contraseña y se entra (requiere las plantillas del paso 2.4.4).
- [ ] **Recuperar contraseña** con una cuenta de prueba real desde `/admin/recuperar`: llega el correo, el enlace
      (`…&type=recovery`) abre `/admin/aceptar`, se define la nueva contraseña y se entra. Igual en `/super/recuperar`.
- [ ] Cabeceras: `curl -sI https://<dominio>/` muestra `Content-Security-Policy`, `X-Frame-Options: DENY`,
      `Referrer-Policy: strict-origin-when-cross-origin` y `Permissions-Policy`; en el navegador, la consola no
      muestra violaciones de CSP en el sitio público (lista en vivo, imágenes), el panel y `/super`.
- [ ] **Apartar → subir comprobante → aprobar**: en el sitio público apartar un número con un teléfono
      de prueba, subir una imagen en la ventana de pago, verlo en *Comprobantes → Pendientes*, aprobarlo y
      comprobar en el verificador que el boleto aparece **PAGADO**. Después liberar el boleto de prueba
      desde *Boletos*.
- [ ] Rechazar un comprobante de prueba con motivo y ver el motivo en el verificador.
- [ ] Exportar CSV de una rifa grande desde *Boletos* (debe terminar en menos de 60 s; ver "Exportación y
      `maxDuration`" abajo).
- [ ] `select jobname, active from cron.job;` muestra `release-expired` activo.
- [ ] Dry run de `scripts/purge-orphan-images.ts` sin imágenes en uso en la lista (antes de programar la limpieza).

## 5. Límites conocidos a medir en producción

### Exportación y `maxDuration` (rifas de 1 M) — **medir en Task 9**
`app/admin/(panel)/boletos/export/route.ts` declara `maxDuration = 60`. Medido desde dev contra staging, una rifa
de 100 000 boletos tardó p50 ≈ 6.9 s (máx. 13 s); una de 1 M vendida por completo es ≈ 10 veces eso y **puede pasar
de 60 s**. Si Vercel corta la función, el CSV llega **truncado** (el stream se interrumpe a la mitad, sin aviso
claro en el navegador). Antes del primer cliente con rifas de ese tamaño:
1. Medir la exportación de una rifa de 1 M desde el despliegue de Vercel, en la misma región que Supabase.
2. Si se acerca a 60 s: subir `maxDuration` (el plan Pro / Fluid compute admite más) o documentar el límite
   al cliente (exportar con filtros por estado o vendedor).

