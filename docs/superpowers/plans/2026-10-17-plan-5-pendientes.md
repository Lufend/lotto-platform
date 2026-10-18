# Plan 5 — Decisiones tomadas y pendientes

Resultado de las Tasks 1–8 del Plan 5 (rama `feat/plan-5`, 2026-10-17). Revisión final: lista para integrar; los puntos de código "antes de producción" ya se arreglaron en una ronda final. **La Task 9 (producción) no ha empezado**: requiere pasos del usuario.

Migraciones aplicadas en staging: 0026–0033 (`public_limits`, `integrity`, `drop_unused`, `performance`, `random_available_cap`, `pulido`, `public_limits_por_rifa`, `proof_precheck_boolean`).

## Decisiones (y su costo si fueran incorrectas)

| Decisión | Costo si está mal |
|---|---|
| Límite `proof:phone` solo en `proof_precheck` (no en `attach_proof`); `proof_precheck` devuelve booleano para que las respuestas negativas también cuenten | Un futuro llamador que salte el precheck no tendría límite |
| Lecturas públicas: sondeo de cuadrícula/ruleta `read:poll:<ip>:<rifa>` 600/min; búsqueda/aleatorio `read:ip` 120/min; `proof:ip` 20/10 min (global) | Muchos compradores tras una misma IP (CGNAT) en lanzamiento podrían topar `proof:ip`; alternativa: por cliente |
| URLs de imágenes validadas solo al cambiar (filas antiguas intactas) | URLs externas antiguas siguen hasta editarse |
| Purga de imágenes huérfanas implementada (script con modo de prueba) pero **no programada** | Se acumulan huérfanas hasta que el usuario la active |
| 404 reales por reescritura a ruta inexistente (Next ignora status en rewrite); hasta 60 s de 404 "suave" tras despublicar | Estado HTTP breve incorrecto |
| Rendimiento medido con rifa de 300 k (límite de 500 MB del plan gratuito); 1 M extrapolado | Números reales de 1 M pendientes |
| CSP con `'unsafe-inline'` en scripts (los nonces no funcionan con prerender parcial); worker del compresor permitido desde jsDelivr | Mitigación XSS más débil; alojar el worker después |
| 9 avisos "high" de `npm audit` en herramientas de desarrollo (braces) sin arreglar (solo con `--force` que rompe) | Exposición solo en desarrollo |
| Invitaciones y recuperación solo con `token_hash`, con página "Continuar" (POST) para que los escáneres de correo no gasten el enlace | Correos reales fallan hasta cambiar las plantillas |
| Recuperación también en `/super` (más allá del plan) | — |
| Color destructivo global `text-red-700` (botón/insignia) por accesibilidad | Contraste al pasar el cursor 4.47:1 |
| Invitar el correo de un superadmin desde un cliente muestra un aviso claro (revela que es personal de la plataforma) | Enumeración menor |
| Analítica de Vercel solo con `VERCEL_ENV=production` y sin eventos de `/admin` ni `/super` | — |
| CI de calidad en cada PR/push; pruebas contra staging solo manuales; sin artefactos con trazas | — |
| `0029` se editó tras su primera aplicación en staging (rama sin integrar) y se reaplicó; archivo = staging | Verificar en T9 que producción aplica el archivo final |

## Antes de producción (Task 9) — pasos del usuario [USUARIO]
1. Crear proyecto Supabase de producción (Pro + PITR recomendado, región cercana a México).
2. Supabase: plantillas "Invite user" y "Reset password" según `docs/DEPLOY.md` §2.4.4; Redirect URLs (`https://<dominio>/admin/aceptar` por cliente y `https://<PLATFORM_DOMAIN>/super/aceptar`); SMTP propio; pg_cron y Realtime.
3. Vercel: proyecto conectado al repo, variables de entorno (`docs/DEPLOY.md`), dominio de plataforma, Analytics y Speed Insights; monitor de disponibilidad sobre `/api/health`.
4. GitHub: secretos del repo (`ops/README.md`), protección de rama opcional.
5. Decidir: programar la purga de imágenes; respaldo con `backup.yml` (opcional; requiere aprobación explícita); `VACUUM FULL` en staging (313 MB vs 288 MB) si se quiere recuperar espacio.

## Antes de producción — verificaciones del agente (Task 9)
- Confirmar el esquema de la extensión `unaccent` en producción antes de 0031.
- Repetir la comprobación de FK entre clientes antes de 0027 (en producción no habrá datos, pero confirmar).
- Medir exportación de 1 M en Vercel (`maxDuration = 60`).
- Verificar que ningún aviso de `npm audit` llega al paquete de ejecución.
- No correr `main` anterior a Plan 5 contra una base con 0028+.

## Después del lanzamiento
- Pruebas: `importTickets` con resultados mixtos; reguardado con imagen antigua por acción; prueba de comportamiento de `spin_retry`; e2e de violaciones CSP; 429 de la ruleta en e2e; limpieza de filas `proof:ip` en pruebas.
- Seguridad: `--i-know-this-is-staging` omite la verificación de producción; `STAGING_REF` fijo; hash de límites con la llave service role; límite de recuperación por correo abusable; usuario sin membresía queda con sesión; acciones fijadas por etiqueta, no SHA; `backup.yml` sin revisores de entorno.
- Rendimiento: exportaciones dispersas (1 RPC por segmento); `/api/health` consulta la base en cada petición.
- UI: contraste hover destructivo; `holderError` sin uso; `www.` en subdominios y verificación de `www.`; acentos fuera de español en búsqueda; "reintentando" se queda tras un error no-429.
- Limpieza: ayudantes e2e duplicados (JPEG), `withSql` sin función, comentarios duplicados, `hydrated()` usa clave privada de React; spec §9 aún menciona "enlace WhatsApp correcto".
