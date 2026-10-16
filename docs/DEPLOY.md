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

Solo para desarrollo y pruebas (no van en Vercel): `SUPABASE_DB_URL` (pooler de sesión, migraciones,
seed y pruebas de BD), `E2E_*_EMAIL` / `E2E_*_PASSWORD` (usuarios de Playwright) y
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

## 3. Alta de un cliente y su dominio

1. Crea el cliente (`tenants`: `slug`, `name`, `status = 'active'`) y su primer administrador
   (`members` con `role = 'admin'`) desde SQL o con un superadmin; después ese admin invita al resto
   desde *Configuración → Usuarios*.
2. Registra el dominio en `tenant_domains` (`domain` en minúsculas y sin puerto, `is_primary = true`).
3. En Vercel: *Project → Settings → Domains* → agrega el dominio y crea en el DNS del cliente el
   registro que indique Vercel (CNAME a `cname.vercel-dns.com` o A al apex). Espera el certificado.
4. En Supabase Auth agrega `https://<dominio>/admin/aceptar` a las Redirect URLs (paso 2.4.3).
5. El proxy resuelve el cliente por el header Host (caché de unos minutos): tras dar de alta un
   dominio puede tardar ese tiempo en responder.

## 4. Lista de verificación manual después de cada despliegue

- [ ] `https://<dominio>/` carga la portada del cliente (logo, rifas) y `/admin` pide iniciar sesión.
- [ ] `ALLOW_DEV_TENANT_HOSTS` **no** existe en Production.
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
