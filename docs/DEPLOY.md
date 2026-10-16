# Despliegue a producción

Guía para publicar la plataforma de rifas (Next.js 16 en Vercel + Supabase). Sigue los pasos en orden y
termina con la lista de verificación manual del final. **Nunca** copies valores de secretos en
documentos, tickets ni chats.

## 1. Variables de entorno en Vercel

Configúralas en *Project → Settings → Environment Variables* (entorno **Production**; repite en
Preview si usas despliegues de vista previa con su propio proyecto de Supabase).

| Variable | Dónde se usa | Notas |
| --- | --- | --- |
| `SUPABASE_URL` | Servidor (`lib/env.ts`, `lib/supabase/*`, `proxy.ts`) | URL del proyecto: `https://<ref>.supabase.co`. |
| `SUPABASE_ANON_KEY` | Servidor (cliente de sesión y lecturas públicas) | Clave pública (anon / publishable). |
| `SUPABASE_SERVICE_ROLE_KEY` | Solo servidor (resolución de cliente por dominio, Storage, invitaciones) | **Secreta.** Nunca con prefijo `NEXT_PUBLIC_`. |
| `NEXT_PUBLIC_SUPABASE_URL` | Navegador (`lib/supabase/browser.ts`: Realtime, sesión del enlace de invitación) | Mismo valor que `SUPABASE_URL`. |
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
`DOTENV_CONFIG_PATH` (lo fija `npm run test:db`). `NODE_ENV` lo define Vercel (`production`).

Referencia de nombres: `.env.example`. Para revisar que no falte ninguna:
`grep -rn "process.env" app lib components proxy.ts`.

## 2. Supabase

### 2.1 Migraciones

```bash
set -a; source .env.production.local; set +a   # archivo local con SUPABASE_DB_URL de producción (no se versiona)
npx supabase db push --db-url "$SUPABASE_DB_URL"
```

Aplica `supabase/migrations/0001…` en orden. Las migraciones aplicadas no se editan: cada cambio va en
un archivo nuevo con el siguiente número.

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

#### Imágenes huérfanas (limpieza diaria) — **[USUARIO]**

Las imágenes subidas que nunca se guardaron (o que se reemplazaron) quedan en el bucket. `0027` crea
`orphan_public_images(p_tenant_id, p_limit)` (solo service_role), que **lista** los objetos
`public-assets/<tenant_id>/…` de un cliente existente, de más de 24 h y sin referencia en ninguna fila
(logo, portadas, imágenes del premio y del boleto, ganador, HTML del premio y aviso de privacidad). El
borrado **no puede** hacerse con SQL (borrar filas de `storage.objects` no borra el archivo y Supabase lo
bloquea con `storage.protect_delete`): lo hace `scripts/purge-orphan-images.ts` con la API de Storage.

```bash
# Revisar primero (dry run, no borra nada):
DOTENV_CONFIG_PATH=.env.production.local npx tsx scripts/purge-orphan-images.ts
# Borrar (opcional: --tenant <uuid> para un solo cliente, --limit <n> por corrida, máximo 10 000):
DOTENV_CONFIG_PATH=.env.production.local npx tsx scripts/purge-orphan-images.ts --apply
```

Programación diaria (no se activa sola; decide tú dónde corre): por ejemplo un workflow de GitHub Actions
con `schedule: - cron: '30 9 * * *'` que ejecute el comando con `--apply` y los secretos `SUPABASE_URL` y
`SUPABASE_SERVICE_ROLE_KEY` del repositorio. No se usa `pg_cron` porque desde SQL no se puede borrar el
archivo. Antes de programarlo en un entorno, corre el dry run y revisa la lista.

### 2.4 Auth (invitaciones del panel)

1. **SMTP propio obligatorio** (*Authentication → Emails → SMTP Settings*). El remitente integrado de
   Supabase solo entrega a los correos del equipo del proyecto y tiene un límite muy bajo por hora: con
   él las invitaciones a administradores y vendedores **no llegan**. Usa un proveedor (Resend, SES,
   Postmark, SendGrid…) con un dominio verificado (SPF/DKIM).
2. **Site URL**: el dominio principal de la plataforma o del primer cliente (`https://…`).
3. **Redirect URLs**: agrega el destino de aceptación de **cada** dominio de cliente:
   `https://<cada-dominio>/admin/aceptar` (o un comodín como `https://*.midominio.mx/admin/aceptar`).
   Si falta, el enlace del correo vuelve a la Site URL y la invitación no se puede completar.
4. Plantilla de invitación: la predeterminada sirve (el panel acepta `token_hash`, `code` y
   `#access_token`). Al abrir el enlace, el panel da 15 min para definir la contraseña.
5. Recomendado: *Email OTP Expiration* de 24 h para invitaciones.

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
se crea por SQL, con un usuario que ya existe en Supabase Auth:

```sql
insert into members (user_id, tenant_id, role)
select id, null, 'superadmin' from auth.users where lower(email) = lower('<correo>');
```

### 3.2 Alta de un cliente (desde `/super/clientes/nuevo`)

1. Captura nombre, identificador (`slug`), dominio, color (opcional) y el correo del primer
   administrador. Al guardar, la plataforma:
   - crea el cliente y su dominio principal (sin verificar) con `super_create_tenant`;
   - agrega el dominio al proyecto de Vercel (`POST /v10/projects/{VERCEL_PROJECT_ID}/domains`). Sin
     `VERCEL_API_TOKEN` este paso se omite y se indica en el resultado;
   - invita al administrador (correo con enlace a `https://<dominio>/admin/aceptar`). Si el correo ya
     tiene una cuenta activa, solo recibe el acceso, sin correo.
2. La pantalla de resultado lista los **pasos pendientes**:
   - **DNS**: el registro para apuntar el dominio (CNAME a `cname.vercel-dns.com` para un subdominio, A
     `76.76.21.21` para el dominio raíz) y, si Vercel lo pide, el registro TXT de verificación. Espera
     el certificado en *Project → Settings → Domains*.
   - **Supabase Auth**: agrega `https://<dominio>/admin/aceptar` a las Redirect URLs (paso 2.4.3). Sin
     ella el enlace de la invitación vuelve a la Site URL. Si la invitación salió antes de agregarla,
     reenvíala desde el panel del cliente cuando esté lista.
3. El proxy resuelve el cliente por el header Host con una caché de 60 s (también para "no
   encontrado"). Si alguien abrió el dominio antes del alta, puede tardar ese tiempo en responder.

### 3.3 Detalle de cliente (`/super/clientes/<id>`)

- **Dominios**: agregar (también en Vercel), *Verificar* (consulta Vercel y guarda si ya está
  verificado; si no, muestra los registros DNS pendientes), *Hacer principal* y *Quitar* (también de
  Vercel). No se puede quitar el dominio principal ni el único: primero marca otro como principal.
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

- [ ] `https://<dominio>/` carga la portada del cliente (logo, rifas) y `/admin` pide iniciar sesión.
- [ ] `ALLOW_DEV_TENANT_HOSTS` **no** existe en Production.
- [ ] `https://<PLATFORM_DOMAIN>/` muestra la landing y `/super` pide iniciar sesión; `/admin` ahí da 404.
- [ ] Iniciar sesión como administrador y ver *Inicio* solo con rifas de ese cliente.
- [ ] **Invitar a un correo real** (bandeja externa al equipo de Supabase) desde *Configuración → Usuarios*:
      el correo llega, el enlace abre `https://<dominio>/admin/aceptar`, se define la contraseña y se entra.
- [ ] **Apartar → subir comprobante → aprobar**: en el sitio público apartar un número con un teléfono
      de prueba, subir una imagen en la ventana de pago, verlo en *Comprobantes → Pendientes*, aprobarlo y
      comprobar en el verificador que el boleto aparece **PAGADO**. Después liberar el boleto de prueba
      desde *Boletos*.
- [ ] Rechazar un comprobante de prueba con motivo y ver el motivo en el verificador.
- [ ] Exportar CSV de una rifa grande desde *Boletos* (debe terminar en menos de 60 s).
- [ ] `select jobname, active from cron.job;` muestra `release-expired` activo.
- [ ] Dry run de `scripts/purge-orphan-images.ts` sin imágenes en uso en la lista (antes de programar la limpieza).
