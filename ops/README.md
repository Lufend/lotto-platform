# Operación: CI, salud, monitoreo y respaldos

Guía de operación de la plataforma (Next.js en Vercel + Supabase). Complementa `docs/DEPLOY.md`. Los pasos
marcados **[USUARIO]** tienen efectos externos (GitHub, Vercel, Supabase) y los hace el dueño del proyecto.
**Nunca** copies valores de secretos en documentos, tickets, logs ni chats.

## 1. Integración continua (GitHub Actions)

| Workflow | Archivo | Cuándo corre | Qué hace | Secretos |
| --- | --- | --- | --- | --- |
| **CI** | `.github/workflows/ci.yml` | Cada PR y cada push a `main` | `npm ci`, `npm run lint`, `npx tsc --noEmit`, `npm run test:unit`, `npm run build` | Ninguno |
| **Staging** | `.github/workflows/staging.yml` | Solo manual (*Actions → Staging → Run workflow*, opción `all` / `db` / `e2e`) | `npm run test:db` y después `npm run e2e` contra la BD de **staging** | Ver tabla de abajo |
| **Backup** | `.github/workflows/backup.yml` | Solo manual (el `schedule` está comentado); **opcional, decisión [USUARIO]** (§4.2) | `pg_dump` cifrado como artefacto privado | `BACKUP_DB_URL`, `BACKUP_PASSPHRASE` |

Notas:

- **Build sin secretos.** `next build` no lee la BD ni exige variables al compilar: sin
  `NEXT_PUBLIC_SUPABASE_URL` la CSP usa `https://*.supabase.co` (solo afecta al artefacto de CI, que no se
  despliega). Vercel compila con sus propias variables (`docs/DEPLOY.md` §1).
- **Node 24** (LTS, el de Vercel). El repo no fija versión (`engines` / `.nvmrc`); si se fija, actualiza
  `node-version` en los workflows.
- **Staging es compartido.** El workflow Staging usa `concurrency: staging-db` (una corrida a la vez) y las
  pruebas limpian solo sus propias filas, pero los candados de `e2e/phone-lock.ts` son por máquina: **no lo
  corras mientras alguien corre la suite e2e local contra staging**. Nunca configures estos secretos con la
  BD de producción.
- **e2e en el runner:** levanta `next dev` (como en local), resuelve `*.localhost` (fija `demo.localhost` y
  `panel.localhost` en `/etc/hosts` y comprueba un `e2e-<n>.localhost` aleatorio), instala Chromium y corre
  `npm run e2e:users` (idempotente; usa las contraseñas de los secretos). Con `CI` Playwright reintenta 2
  veces. La medición de rendimiento (`perf.spec.ts`) en un runner compartido puede salir más lenta que en local.
- **Sin trazas ni artefactos de e2e.** Con `CI`, `playwright.config.ts` desactiva las trazas (graban lo
  tecleado —contraseñas E2E—, cookies y tokens de sesión) y el workflow **no** sube `test-results/` ni
  `e2e/.auth/` (estado de sesión): los artefactos de Actions los descarga cualquiera con lectura del repo y
  GitHub solo enmascara secretos en los logs. El diagnóstico de un fallo va en el log (reporter `list`); para
  depurar con trazas, reproducir en local. El único artefacto de los workflows es el respaldo cifrado (§4.2).
- Los secretos se pasan como variables de entorno **solo a los pasos que los usan** (no a `npm ci` ni a la
  instalación de Chromium); GitHub los enmascara en los logs y los workflows solo comprueban que existan
  (nunca los imprimen).

### 1.1 Secretos del repositorio — **[USUARIO]**

En GitHub: `Lufend/lotto-platform` → *Settings → Secrets and variables → Actions → New repository secret*.
Valores = los de `.env.test` local (proyecto de staging `zghuxizexhxvlvauyoyq`).

| Secreto | Valor (de `.env.test`) | Lo usa |
| --- | --- | --- |
| `STAGING_SUPABASE_URL` | `SUPABASE_URL` | Staging (db + e2e; también como `NEXT_PUBLIC_SUPABASE_URL`) |
| `STAGING_SUPABASE_ANON_KEY` | `SUPABASE_ANON_KEY` | Staging (también como `NEXT_PUBLIC_SUPABASE_ANON_KEY`) |
| `STAGING_SUPABASE_SERVICE_ROLE_KEY` | `SUPABASE_SERVICE_ROLE_KEY` | Staging |
| `STAGING_SUPABASE_DB_URL` | `SUPABASE_DB_URL` (pooler de **sesión**) | Staging |
| `E2E_ADMIN_EMAIL` / `E2E_ADMIN_PASSWORD` | iguales | Staging (e2e) |
| `E2E_SELLER_EMAIL` / `E2E_SELLER_PASSWORD` | iguales | Staging (e2e) |
| `E2E_OUTSIDER_EMAIL` / `E2E_OUTSIDER_PASSWORD` | iguales | Staging (e2e) |
| `E2E_SUPER_EMAIL` / `E2E_SUPER_PASSWORD` | iguales | Staging (e2e) |
| `BACKUP_DB_URL` | Pooler de sesión del proyecto a respaldar (producción) | Backup (opcional, §4.2) |
| `BACKUP_PASSPHRASE` | Frase larga aleatoria; guárdala también fuera de GitHub (gestor de contraseñas) | Backup (opcional, §4.2) |

`PLATFORM_DOMAIN` no es secreto: el workflow fija `panel.localhost`.

Recomendado **[USUARIO]**: *Settings → Branches → Branch protection* en `main` exigiendo el check
"CI / lint · tsc · unit · build" antes de fusionar.

## 2. Chequeo de salud: `GET /api/health`

- Responde `200 {"ok":true,"version":"<sha>","db":"ok"}` o `503 {"ok":false,…,"db":"error"}` con
  `Cache-Control: no-store`. También acepta `HEAD` (mismo status, sin cuerpo).
- `version` = `VERCEL_GIT_COMMIT_SHA` (commit desplegado) o, fuera de Vercel, la versión de `package.json`.
- `db`: una lectura trivial con service role (HEAD de a lo más una fila de `tenants`, tope de 3 s). No
  devuelve filas, conteos, errores ni datos de clientes.
- Funciona en **cualquier host** (dominio de plataforma, dominio de cliente o desconocido): `proxy.ts` la deja
  pasar antes de resolver el cliente. Código: `app/api/health/route.ts`, `lib/api/health.ts`.

Comprobar a mano: `curl -i https://<PLATFORM_DOMAIN>/api/health`.

## 3. Monitoreo

### 3.1 Vercel Web Analytics y Speed Insights

`@vercel/analytics` y `@vercel/speed-insights` se montan en `app/layout.tsx` (`components/shared/monitoring.tsx`)
**solo en el despliegue de producción de Vercel** (`VERCEL_ENV=production`); en Preview, desarrollo, e2e y
`next start` local no se cargan. Sin PII (`lib/monitoring.ts`, `beforeSend` de ambos):

- Los eventos del panel (`/admin/**`, que incluye `/admin/participantes/<teléfono>`) y de `/super/**` **no se
  envían**.
- Del sitio público solo llega origen + ruta: se quitan la query (`next=`, `?n=`, tokens) y el hash, y cualquier
  serie de 7 o más dígitos en la ruta se reemplaza por `[n]`.

Los scripts y los envíos van a `/_vercel/insights/*` y `/_vercel/speed-insights/*` del mismo dominio, que la
CSP ya permite (`'self'`); `va.vercel-scripts.com` sigue permitido para los scripts de depuración.

**[USUARIO]** En Vercel: *Project → Analytics → Enable* y *Project → Speed Insights → Enable* (sin esto, las
rutas `/_vercel/…` responden 404 y no se registra nada; la app funciona igual).

### 3.2 Alertas — **[USUARIO]**

- **Disponibilidad:** un monitor externo (p. ej. Better Stack, UptimeRobot o Checkly; plan gratuito basta)
  sobre `https://<PLATFORM_DOMAIN>/api/health` y sobre el dominio de un cliente, cada 1–5 min, alertando por
  correo si no responde 200 dos veces seguidas. Un `503` significa que la app no alcanza Supabase.
- **Errores de la app:** Vercel → *Project → Settings → Notifications* (despliegues fallidos) y revisar
  *Logs* filtrando por nivel `error` (la app registra errores sin PII: `logApiError`, `[proxy]`, `[health]`).
  Con plan Pro de Vercel se pueden crear alertas sobre errores 5xx o mandar los logs a un servicio externo
  (*Log Drains*).
- **Supabase:** *Project → Settings → Notifications / Usage* (uso de disco, conexiones, cuota del plan).

### 3.3 Sentry (opcional, no instalado)

Si se necesita rastreo de excepciones con stack traces: `@sentry/nextjs` con `sendDefaultPii: false`, sin
replays de sesión, `beforeSend` que quite query strings, cuerpos de petición y teléfonos, y agregar su
origen de ingesta a `connect-src` en `lib/security-headers.ts`. No se agregó para mantener la superficie de
datos mínima.

## 4. Respaldos

Qué hay que proteger: la BD de Supabase (esquemas `public` y `auth`). Los **archivos** de Storage (logos,
portadas, comprobantes) **no** van en `pg_dump` ni en PITR (solo sus metadatos en `storage.objects`); si se
requiere, respaldarlos aparte con la API S3 de Supabase Storage (p. ej. `rclone sync`) — decisión **[USUARIO]**.

### 4.1 Producción: Supabase Pro + PITR (recomendado) — **[USUARIO]**

1. Plan **Pro** del proyecto de producción (incluye respaldos diarios con 7 días de retención).
2. Activar el add-on **Point-in-Time Recovery** (*Project → Settings → Add-ons → PITR*), retención de 7 días
   como mínimo. Permite volver a cualquier segundo dentro de la ventana.
3. Anotar en el gestor de contraseñas el ref del proyecto y quién puede restaurar.

### 4.2 Alternativa o complemento: `pg_dump` programado (opcional, decisión [USUARIO])

> **Requiere aprobación explícita del dueño.** Lee la BD de **producción** (solo lectura) de forma recurrente:
> es una excepción permanente a la regla de "nada corre contra producción". No se activa ni se corre sin que
> el usuario lo decida.

`.github/workflows/backup.yml`: `pg_dump` 17 (misma versión mayor del servidor) de `public` + `auth`,
`--no-owner --no-privileges`, formato custom, **cifrado con GPG AES256** antes de salir del runner y subido como
artefacto del repositorio privado (retención 30 días). Para activarlo **[USUARIO]**: crear los secretos
`BACKUP_DB_URL` y `BACKUP_PASSPHRASE`, correrlo una vez a mano y, si funciona, descomentar `schedule`. Los
artefactos de Actions los puede descargar cualquiera con acceso de lectura al repo: por eso van cifrados.
Para retención mayor, copiar el `.gpg` a un bucket privado.

Descifrar: `gpg --decrypt db-<fecha>.dump.gpg > db.dump` (pide la frase).

### 4.3 Ensayo de restauración (hecho el 2026-10-17)

Regla: **nunca** se restaura sobre staging ni sobre ninguna BD compartida; el ensayo restaura en un Postgres
local desechable. El dump tiene datos personales: va a una carpeta temporal y se borra al terminar; nunca se
sube al repo.

Requisitos: Docker. Se usa la imagen `postgres:17` también como cliente (`pg_dump`/`pg_restore` 17 = versión
del servidor de Supabase; un `pg_dump` más viejo que el servidor falla).

```bash
# 0. Carpeta temporal privada y SOLO la URL de la BD de origen (pooler de sesión), sin imprimirla.
DRILL=$(mktemp -d); chmod 700 "$DRILL"
export SUPABASE_DB_URL="$(set -a; . ./.env.test; printf %s "$SUPABASE_DB_URL")"   # staging; subshell: no exporta el resto
cat > "$DRILL/counts.sql" <<'SQL'
select 'tenants', count(*) from public.tenants union all
select 'tenant_domains', count(*) from public.tenant_domains union all
select 'raffles', count(*) from public.raffles union all
select 'tickets', count(*) from public.tickets union all
select 'reservations', count(*) from public.reservations union all
select 'payment_proofs', count(*) from public.payment_proofs union all
select 'contacts', count(*) from public.contacts union all
select 'roulette_draws', count(*) from public.roulette_draws union all
select 'auth.users', count(*) from auth.users
order by 1;
SQL

# 1. Volcado (solo lectura): public + auth, sin dueños ni permisos.
docker run --rm -e SUPABASE_DB_URL -v "$DRILL":/dump postgres:17 sh -c \
  'pg_dump "$SUPABASE_DB_URL" --no-owner --no-privileges --schema=public --schema=auth --format=custom --file=/dump/db.dump'

# 2. Conteos de referencia en el origen.
docker run --rm -e SUPABASE_DB_URL -v "$DRILL":/dump postgres:17 sh -c \
  'psql "$SUPABASE_DB_URL" -At -F" " -f /dump/counts.sql' > "$DRILL/origen.txt"

# 3. Postgres local desechable + lo que Supabase trae de fábrica (roles y extensiones que el dump referencia).
docker run -d --name restore-drill -e POSTGRES_PASSWORD=solo-local -e POSTGRES_DB=drill -v "$DRILL":/dump postgres:17
sleep 5
docker exec -i restore-drill psql -U postgres -d drill -v ON_ERROR_STOP=1 <<'SQL'
drop schema public; -- el dump la crea
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema extensions;
create extension pgcrypto schema extensions;
create extension unaccent schema extensions;
create extension "uuid-ossp" schema extensions;
SQL

# 4. Restaurar (falla al primer error).
docker exec restore-drill pg_restore -U postgres -d drill --no-owner --no-privileges --exit-on-error /dump/db.dump

# 5. Verificar: mismos conteos que el origen.
docker exec restore-drill psql -U postgres -d drill -At -F" " -f /dump/counts.sql > "$DRILL/restaurado.txt"
diff "$DRILL/origen.txt" "$DRILL/restaurado.txt" && echo "CONTEOS IGUALES"

# 6. Limpiar: BD, contenedor y dump.
docker exec restore-drill dropdb -U postgres drill
docker rm -f restore-drill
docker run --rm -v "$DRILL":/dump postgres:17 sh -c 'rm -f /dump/*'   # archivos creados por root del contenedor
rm -rf "$DRILL"
unset SUPABASE_DB_URL
```

**Resultado del ensayo (staging, 2026-10-17):** servidor y `pg_dump` 17.11; volcado de `public` + `auth`
en ~26 s (≈0.5 MB comprimido); `pg_restore --exit-on-error` sin errores; conteos idénticos en `tenants` (1),
`tenant_domains` (1), `raffles` (2), `tickets` (20 002), `reservations` (3), `payment_proofs` (1),
`contacts` (2), `roulette_draws` (0) y `auth.users` (5); también coinciden funciones de `public` (98),
políticas RLS (26) y triggers (18). BD local, contenedor y dump borrados al terminar.

Límites conocidos del ensayo:

- No incluye `storage` (metadatos de archivos), `cron` (trabajos de `pg_cron`: se recrean con las
  migraciones), `vault` ni los esquemas internos de Supabase (`realtime`, `supabase_functions`…).
- En Postgres "pelado" faltan `pg_cron`, `pg_net` y los roles internos de Supabase; el ensayo valida que el
  dump es completo y consistente, no el arranque de la app sobre esa BD.
- Repetirlo contra staging después de cambios grandes de esquema, anotando aquí fecha y conteos.
- **Ensayo con producción (opcional, decisión [USUARIO]):** repetirlo trimestralmente con un volcado de
  solo lectura de producción → Postgres local da más confianza, pero lee producción y baja sus datos
  personales a una máquina: solo con aprobación explícita del dueño en cada ocasión.

### 4.4 Restaurar producción ante un incidente — **[USUARIO]**

1. **Contener:** poner en mantenimiento lo afectado (suspender el cliente desde `/super`, o pausar el proyecto
   de Vercel) para que no entren escrituras nuevas mientras se decide. Anotar la hora (UTC) del incidente.
2. **Elegir el punto:** el último momento bueno (antes del borrado o corrupción).
3. **Con PITR (recomendado):** Supabase → *Database → Backups → Point in Time* → elegir fecha y hora →
   *Restore*. Restaura **en el mismo proyecto** (hay minutos de inactividad; las URL y claves no cambian, no hay
   que tocar Vercel). Sin PITR, *Scheduled backups* restaura el respaldo diario (pierde hasta 24 h).
4. **Con un `pg_dump` (§4.2)** — a un **proyecto nuevo** de Supabase (nunca encima del dañado):
   1. Crear el proyecto (misma región), habilitar extensiones (`docs/DEPLOY.md` §2.2) y aplicar las
      migraciones: `SUPABASE_DB_URL=<pooler del nuevo> npm run db:push`.
   2. Descifrar el dump (§4.2) y restaurar **solo datos**, primero `auth` y luego `public`, con los
      triggers desactivados durante la carga:
      ```bash
      pg_restore --data-only --no-owner --no-privileges --schema=auth   -f auth.sql   db.dump
      pg_restore --data-only --no-owner --no-privileges --schema=public -f public.sql db.dump
      PGOPTIONS='-c session_replication_role=replica' psql "$NEW_DB_URL" -v ON_ERROR_STOP=1 -f auth.sql
      PGOPTIONS='-c session_replication_role=replica' psql "$NEW_DB_URL" -v ON_ERROR_STOP=1 -f public.sql
      ```
      (Si `auth.sql` choca con filas que Supabase crea solo, como `auth.schema_migrations`, quitar esas
      tablas del archivo o restaurar con `--table` solo `users`, `identities`.) Usar el cliente
      `postgres:17` como en §4.3.
   3. Recrear los trabajos de `pg_cron` (los crean las migraciones) y volver a subir los archivos de Storage
      si se perdieron.
   4. En Vercel cambiar `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` y las
      `NEXT_PUBLIC_*` al proyecto nuevo y **redesplegar** (la CSP toma la URL al compilar). Reconfigurar Auth
      (plantillas, Redirect URLs, SMTP: `docs/DEPLOY.md` §2.4).
5. **Verificar:** `GET /api/health` → `db: "ok"`; conteos de §4.5 contra los esperados; la lista de
   verificación manual de `docs/DEPLOY.md` §4.
6. **Reabrir** (reactivar clientes / despausar) y escribir una nota del incidente: causa, punto restaurado y
   datos perdidos entre ese punto y el incidente.

### 4.5 Consulta de conteos

```sql
select 'tenants', count(*) from public.tenants union all
select 'tenant_domains', count(*) from public.tenant_domains union all
select 'raffles', count(*) from public.raffles union all
select 'tickets', count(*) from public.tickets union all
select 'reservations', count(*) from public.reservations union all
select 'payment_proofs', count(*) from public.payment_proofs union all
select 'contacts', count(*) from public.contacts union all
select 'roulette_draws', count(*) from public.roulette_draws union all
select 'auth.users', count(*) from auth.users
order by 1;
```
