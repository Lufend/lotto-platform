# Bitácora de salida a producción

Lista ordenada para publicar la plataforma por primera vez (Plan 5, Task 9). Complementa `docs/DEPLOY.md`
(referencia de cada ajuste) y `ops/README.md` (CI, monitoreo y respaldos). Sigue los pasos **en orden**, marca
cada casilla al terminarla y llena el registro de cada fase (fecha, quién, resultado). Si un paso falla, detente
y anótalo en *Incidencias* antes de seguir.

- **[USUARIO]**: lo hace el dueño del proyecto (cuentas, pagos, DNS, paneles de Supabase/Vercel/GitHub).
- **[AGENTE]**: comando del repositorio; lo corre el agente (o el usuario) en la máquina que tiene
  `.env.prod-ops`. Todos los comandos de verificación son **de solo lectura**, salvo `prod:db-push` y
  `prod:superadmin`, que escriben a propósito. Todos se niegan si alguna URL que usan no es del proyecto
  `PROD_REF` o si `PROD_REF` es staging; cargan `.env.prod-ops` con override (los valores del shell no ganan).
- **Nunca** pegues valores de `.env.prod-ops` (URLs de conexión, claves, contraseñas) en esta bitácora,
  tickets, chats ni commits. Aquí solo se anotan resultados.

> Las rutas de clic corresponden a los paneles de Supabase y Vercel a la fecha de esta bitácora; si un menú
> cambió de nombre, busca la opción equivalente y corrige aquí la ruta.

---

## Fase 0 — Preparación en el repositorio (hecha)

- [x] Herramientas: `npm run prod:preflight` (`scripts/prod-preflight.ts`), `npm run prod:db-push`
      (`scripts/prod-db-push.ts`), `npm run prod:superadmin` (`scripts/create-superadmin.ts`), `.env.prod-ops.example`, `npm run audit:prod`.
- [x] Probadas solo contra **staging** (lectura): sin `PROD_REF` o con `PROD_REF` = staging sin `--allow-staging`,
      preflight y superadmin se niegan; `prod:db-push` no tiene excepción para staging (nunca se corrió); con la bandera, la
      fase previa marca "public no vacío" y la posterior todo en verde salvo "existe el cliente demo" (lo esperado
      en staging). `prod:superadmin` se niega con staging sin `--allow-staging` y con un superadmin existente sin
      `--force`; `--allow-staging --dry-run --force` valida todo sin escribir.
- [x] **Auditoría de dependencias de ejecución** (`npm run audit:prod` = `npm audit --omit=dev`):

  | Fecha | Resultado runtime (`--omit=dev`) | Auditoría completa | Conclusión |
  | --- | --- | --- | --- |
  | 2026-10-17 | **0 vulnerabilidades** | 9 *high* (todas en devDependencies: `braces` vía herramientas de desarrollo) | Ningún aviso high/critical llega al paquete de ejecución. |

  Repite `npm run audit:prod` el día de la salida y anota el resultado en la tabla.

**Registro:** fecha 2026-10-17 · quién: agente · resultado: listo para la Fase 1.

---

## Fase 1 — Proyecto Supabase de producción [USUARIO]

- [ ] *supabase.com/dashboard → New project*: organización, nombre (p. ej. `rifas-produccion`), contraseña de BD
      larga y aleatoria (guárdala en el gestor de contraseñas), **región cercana a México** (p. ej. *East US (North
      Virginia)* o *West US*; anota cuál para elegir la misma en Vercel).
- [ ] Plan **Pro** y *Project Settings → Add-ons → Point-in-Time Recovery* (7 días mínimo). Ver `ops/README.md` §4.1.
- [ ] *Database → Extensions*:
  - [ ] **pg_cron**: *Enable* (obligatoria antes de las migraciones; 0012 programa los trabajos).
  - [ ] **pgcrypto**: debe aparecer habilitada en el esquema `extensions` (viene así por defecto).
  - [ ] **unaccent**: **déjala deshabilitada** (0031 la crea en `extensions`). Si ya está habilitada en otro
        esquema (p. ej. `public`), 0031 fallaría: el preflight lo marca.
- [ ] Crea en tu máquina `.env.prod-ops` (copia de `.env.prod-ops.example`; ya está en `.gitignore`) con:
  - `PROD_REF`: el ref del proyecto de producción (20 caracteres, el `<ref>` de `https://<ref>.supabase.co`;
    *Project Settings → General → Project ID*). Es la referencia contra la que se comprueba cada URL.
  - `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` (*Project Settings → API Keys / Data API*).
  - `PROD_DB_URL` y `SUPABASE_DB_URL` con el mismo valor: botón *Connect* (arriba) → *Session pooler* (puerto
    5432), con la contraseña de BD.
  - `PLATFORM_DOMAIN`: dominio de la plataforma sin `https://` (p. ej. `plataforma.mx`).

  > **Por qué este nombre:** Next.js carga solo `.env`, `.env.local` y `.env.<entorno>[.local]`; `.env.prod-ops`
  > no encaja en ese patrón, así que ningún `next dev`/`build`/`start` local puede apuntar a producción por
  > accidente. Solo lo leen las herramientas de esta bitácora.

**Registro:** fecha ____ · quién ____ · región ____ · resultado ____

---

## Fase 2 — Verificación previa y migraciones [AGENTE]

- [ ] **Preflight (antes de migrar)** — solo lectura, transacción `begin read only`:

  ```bash
  npm run prod:preflight
  ```

  Debe terminar en `RESULTADO: listo para aplicar las migraciones` (código 0). Revisa: Postgres ≥ 15;
  pgcrypto y pg_cron instaladas, unaccent ausente o en `extensions`; `schema_migrations` sin versiones; esquema
  public vacío; FKs entre clientes de 0027 (`covers.raffle_id`, `members.seller_id`) en 0 (vacías en una BD nueva).
  Se niega si falta `PROD_REF`, si es staging o si `PROD_DB_URL`, `SUPABASE_DB_URL` o `SUPABASE_URL` (las que
  estén definidas) no son de ese proyecto.

- [ ] **Migraciones 0001…última** (sin seed), con el push protegido:

  ```bash
  npm run prod:db-push -- --dry-run   # lista lo que aplicaría, sin aplicar
  npm run prod:db-push
  ```

  `prod:db-push` exige `.env.prod-ops`, lo carga con override, comprueba que `SUPABASE_DB_URL` y `PROD_DB_URL`
  (y `SUPABASE_URL`) sean del proyecto `PROD_REF` (nunca staging) y solo entonces corre el `npm run db:push`
  existente (`npx supabase db push --db-url "$SUPABASE_DB_URL"`). **No** uses `npm run db:push` directo contra
  producción: no tiene guardas. Confirma la lista de migraciones que muestra
  la CLI (deben ser todas, en orden). **No** corras `npm run db:seed` ni `npm run e2e:users` contra producción.
  Producción aplica los archivos actuales del repo (incluido el `0029` final, que se editó tras su primera
  aplicación en staging).

- [ ] **Preflight (después de migrar)**:

  ```bash
  npm run prod:preflight -- --post
  ```

  Debe terminar en `RESULTADO: base de producción verificada`. Revisa: todas las migraciones del repo aplicadas
  (y ninguna extra); EXECUTE de cada función de public según la política compartida con
  `tests/db/privileges.test.ts` (`lib/db/function-privileges.ts`) y default privileges sin EXECUTE a
  PUBLIC/anon/authenticated; RLS en todas las tablas de public; trabajos de pg_cron `release-expired`
  (`*/5 * * * *`) y `purge-rate-limits` (`17 3 * * *`) activos; sin cliente `demo`.

**Registro:** fecha ____ · quién ____ · preflight previo ____ · última migración aplicada ____ · preflight `--post` ____

---

## Fase 3 — Auth, Realtime y respaldos en Supabase [USUARIO]

Detalle y textos exactos: `docs/DEPLOY.md` §2.4.

- [ ] *Authentication → Emails → SMTP Settings*: **SMTP propio** (Resend, SES, Postmark…) con dominio
      verificado (SPF/DKIM). Sin esto los correos no llegan.
- [ ] *Authentication → Emails → Templates*:
  - [ ] **Invite user**: asunto y cuerpo de `docs/DEPLOY.md` §2.4.4 (enlace
        `{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=invite`).
  - [ ] **Reset password**: asunto y cuerpo de §2.4.4 (`…&type=recovery`).
- [ ] *Authentication → URL Configuration*:
  - [ ] **Site URL**: `https://<PLATFORM_DOMAIN>`.
  - [ ] **Redirect URLs**: `https://<PLATFORM_DOMAIN>/super/aceptar` (y después, por cliente,
        `https://<dominio>/admin/aceptar`; Fase 7).
- [ ] *Authentication → Sign In / Providers → Email*: *Email OTP Expiration* de 24 h (recomendado, §2.4.5).
- [ ] **Realtime** activo (*Realtime* en el menú del proyecto; el mapa de boletos usa `realtime.send`).
- [ ] *Storage*: existen `proofs` (privado) y `public-assets` (público); los crea 0012.
- [ ] *Project Settings → Notifications / Usage*: alertas de uso del plan (opcional, `ops/README.md` §3.2).

**Registro:** fecha ____ · quién ____ · proveedor SMTP ____ · resultado ____

---

## Fase 4 — Vercel [USUARIO]

Requisito: el código del Plan 5 (y esta rama) fusionado en `main`. **Nunca** despliegues un `main` anterior al
Plan 5 contra esta BD (le faltan columnas que 0028 quitó; `docs/DEPLOY.md` §2.1).

- [ ] *vercel.com → Add New… → Project → Import Git Repository* → `Lufend/lotto-platform`, rama de producción
      `main`, framework Next.js (detección automática).
- [ ] *Project → Settings → Environment Variables* (entorno **Production**), según la tabla de
      `docs/DEPLOY.md` §1: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`,
      `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `PLATFORM_DOMAIN`, `VERCEL_API_TOKEN`,
      `VERCEL_PROJECT_ID`, `VERCEL_TEAM_ID` (si es de equipo) y opcionales `PLATFORM_NAME`,
      `PLATFORM_CONTACT_EMAIL`. **No** definas `ALLOW_DEV_TENANT_HOSTS`. Si la Preview usa staging, sus variables
      van solo en *Preview*.
- [ ] *Project → Settings → Functions → Function Region*: la misma región que Supabase (Fase 1).
- [ ] *Project → Settings → Domains → Add*: `PLATFORM_DOMAIN`; crea en tu DNS el registro que indique Vercel
      y espera el certificado.
- [ ] *Deployments*: redeploy de `main` después de cargar las variables (las `NEXT_PUBLIC_*` se leen al compilar).
- [ ] *Project → Analytics → Enable* y *Project → Speed Insights → Enable* (`ops/README.md` §3.1).
- [ ] *Project → Settings → Notifications*: despliegues fallidos.
- [ ] Monitor de disponibilidad externo sobre `https://<PLATFORM_DOMAIN>/api/health` (`ops/README.md` §3.2).

**Registro:** fecha ____ · quién ____ · commit desplegado ____ · resultado ____

---

## Fase 5 — Superadmin inicial [AGENTE + USUARIO]

- [ ] [AGENTE] Prueba sin escribir (valida entorno, guarda de staging, que no haya otro superadmin y busca el correo):

  ```bash
  npm run prod:superadmin -- --email <correo-del-dueño> --dry-run
  ```

- [ ] [AGENTE] Ejecución real (uso único):

  ```bash
  npm run prod:superadmin -- --email <correo-del-dueño>
  ```

  Imprime solo `invitación enviada a <correo>` (cuenta nueva: invitación con `redirectTo`
  `https://<PLATFORM_DOMAIN>/super/aceptar` y membresía `superadmin` global) o `ya existía; ahora es superadmin`
  (cuenta existente: solo la membresía; define o recupera la contraseña en `/super/recuperar`). Se niega si ya
  hay un superadmin (`--force` solo si de verdad hace falta otro).
- [ ] [USUARIO] Abrir el correo → *Aceptar la invitación* → *Continuar* → definir contraseña → entra a `/super`.

**Registro:** fecha ____ · quién ____ · salida del script ____ · aceptación ____

---

## Fase 6 — GitHub y decisiones pendientes [USUARIO]

- [ ] *GitHub → Lufend/lotto-platform → Settings → Secrets and variables → Actions*: secretos de staging de
      `ops/README.md` §1.1 (si faltan). **Nunca** pongas ahí la BD de producción, salvo los de respaldo si se decide.
- [ ] *Settings → Branches → Branch protection* en `main` con el check "CI / lint · tsc · unit · build" (opcional).
- [ ] Decidir y anotar:
  - [ ] Programar la purga de imágenes huérfanas (`docs/DEPLOY.md`, "Imágenes huérfanas"): sí / no / después.
  - [ ] Respaldo con `backup.yml` (`ops/README.md` §4.2; lee producción de forma recurrente, requiere
        aprobación explícita): sí / no.
  - [ ] `VACUUM FULL` en staging para recuperar espacio: sí / no.

**Registro:** fecha ____ · quién ____ · decisiones ____

---

## Fase 7 — Primer cliente real [USUARIO]

- [ ] `/super/clientes/nuevo`: nombre, identificador, dominio, color, correo del primer administrador
      (`docs/DEPLOY.md` §3.2).
- [ ] DNS del dominio del cliente según la pantalla de resultado (CNAME / A y `www`); esperar el certificado en
      *Vercel → Project → Settings → Domains*; *Verificar* en `/super/clientes/<id>`.
- [ ] *Supabase → Authentication → URL Configuration → Redirect URLs*: `https://<dominio>/admin/aceptar`.
      Si la invitación salió antes, reenviarla.

**Registro:** fecha ____ · quién ____ · cliente / dominio ____ · resultado ____

---

## Fase 8 — Verificación final

### 8.1 Solo lectura [AGENTE]

- [ ] `npm run prod:preflight -- --post` otra vez (sin cliente `demo`, todo en verde).
- [ ] `curl -i https://<PLATFORM_DOMAIN>/api/health` → `200`, `"db":"ok"`, `version` = commit desplegado.
- [ ] `curl -sI https://<dominio>/` → `Content-Security-Policy`, `X-Frame-Options: DENY`,
      `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`.
- [ ] `npm run audit:prod` sin high/critical (anotar en la tabla de la Fase 0).

### 8.2 Recorrido manual guiado [USUARIO, con el agente]

Con un cliente de prueba o el primer cliente, y teléfonos/correos de prueba propios:

- [ ] `https://<PLATFORM_DOMAIN>/` muestra la landing; `/super` pide sesión; `/admin` ahí da 404.
- [ ] `https://<dominio>/` muestra la portada del cliente; `/admin` pide sesión.
- [ ] **Invitación a un correo real** (fuera del equipo de Supabase) desde *Configuración → Usuarios*: llega, el
      enlace abre `/admin/aceptar?token_hash=…&type=invite`, *Continuar*, contraseña, entra.
- [ ] **Recuperar contraseña** en `/admin/recuperar` y en `/super/recuperar`: llega, se define, entra.
- [ ] **Apartar** un número en el sitio público con un teléfono de prueba.
- [ ] **Subir comprobante** en la ventana de pago; aparece en *Comprobantes → Pendientes*.
- [ ] **Aprobar**: el verificador muestra el boleto **PAGADO**.
- [ ] **Rechazar y reenviar**: apartar otro, subir comprobante, rechazar con motivo (el verificador muestra el
      motivo), volver a subir y aprobar.
- [ ] **Ruleta**: girar desde el panel; la ruleta pública muestra el resultado.
- [ ] **Ganador**: fijar el ganador; aparece en la página pública de ganadores. Después quitarlo si era prueba.
- [ ] **Suspensión**: suspender el cliente desde `/super/clientes/<id>` → el sitio y `/admin` muestran "Sitio en
      mantenimiento" (≤ 60 s); activarlo de nuevo → vuelve.
- [ ] Consola del navegador sin violaciones de CSP en sitio público, panel y `/super`.
- [ ] Vercel *Analytics* registra visitas del sitio público (no de `/admin` ni `/super`).
- [ ] `select jobname, active from cron.job;` (*Supabase → SQL Editor*) muestra ambos trabajos activos.
- [ ] Exportar CSV desde *Boletos*. Si algún cliente tendrá rifas de ~1 M, medir la exportación desde Vercel
      (`maxDuration = 60`, `docs/DEPLOY.md` §5) y anotar el tiempo: ____ s.
- [ ] Liberar boletos de prueba y borrar los datos de prueba desde el panel.

**Registro:** fecha ____ · quién ____ · resultado ____

---

## Fase 9 — Cierre

- [ ] Actualizar `docs/superpowers/plans/2026-10-17-plan-5-pendientes.md`: lo resuelto y la decisión de cada
      punto restante.

**Registro:** fecha ____ · quién ____

---

## Reversión (rollback)

- **Preflight falla (Fase 2):** no apliques nada. Corrige lo indicado (extensiones en *Database → Extensions*,
  proyecto equivocado en `.env.prod-ops`) y repite.
- **`prod:db-push` falla a la mitad:** la CLI solo registra en `schema_migrations` las migraciones que terminaron.
  Lee el error, corrige la causa (normalmente una extensión) y vuelve a correr `npm run prod:db-push` (aplica las
  pendientes); `prod:preflight -- --post` dice cuáles faltan. Las migraciones aplicadas **no** se editan. Como
  aún no hay datos, ante un estado dudoso (p. ej. una migración que dejó cambios a medias) la salida más limpia
  es crear un proyecto de Supabase nuevo y empezar la Fase 1 de nuevo (nunca `supabase db reset` contra un
  proyecto remoto).
- **Seed aplicado por error:** borrar el cliente `demo` (*SQL Editor*: `delete from tenants where slug = 'demo';`,
  borra en cascada) y las cuentas `E2E_*` en *Authentication → Users*; repetir `prod:preflight -- --post`.
- **Despliegue de Vercel roto:** *Project → Deployments* → despliegue anterior bueno → *⋯ → Instant Rollback*
  (o *Promote to Production*). El código debe ser del Plan 5 en adelante (compatible con la BD ≥ 0028).
- **Superadmin equivocado:** *SQL Editor*:
  `delete from members where tenant_id is null and role = 'superadmin' and user_id = (select id from auth.users where lower(email) = lower('<correo>'));`
  y, si la cuenta no debe existir, borrarla en *Authentication → Users*. Luego repetir la Fase 5.
- **Cliente o dominio mal dado de alta:** `/super/clientes/<id>` → quitar dominio / suspender; quitar su
  Redirect URL en Supabase.
- **Con datos reales:** restaurar con PITR (*Project Settings → Database → Backups → Point in Time*) al
  segundo previo al problema; ver `ops/README.md` §4. Restaurar reemplaza la BD completa: avisar a los clientes.

---

## Incidencias

| Fecha | Fase / paso | Qué pasó | Cómo se resolvió | Quién |
| --- | --- | --- | --- | --- |
| | | | | |
