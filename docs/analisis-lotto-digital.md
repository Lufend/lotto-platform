# Análisis técnico — Plataforma de rifas "Lotto Digital"

Sitios analizados: `rfstamaulipas.com` (Rifas Tamaulipas) y `rifaelmorro.com`.
Fecha: 2026-10-13. Método: descarga de bundles públicos + análisis estático con REA
(`analyze_javascript_application`, 510 módulos webpack recuperados, evidencia
`ev_5ff66e91…`), lectura del código embellecido, consulta de los endpoints públicos
de lectura que la propia página usa, y navegación real con navegador.

> **Observado** = visto en código o respuestas reales. **Inferido** = deducción.
> No se hizo ningún POST (no se apartaron boletos ni se subieron pagos reales).

---

## 1. Hallazgo principal: un solo producto, muchos clientes

| | rfstamaulipas.com | rifaelmorro.com |
|---|---|---|
| Frontend | React SPA (Create React App), mismo código | idéntico |
| `main.js` | 339 853 bytes | 339 853 bytes (mismo tamaño) |
| Diferencia en código | **solo** la URL del backend | — |
| Backend | `uzy8u28vuh.execute-api.us-east-1.amazonaws.com/prod` | `ua8n51d93k.execute-api.us-east-2.amazonaws.com/prod` |

**Observado:** el diff byte a byte entre ambos `main.js` son 75 bytes: la URL de API
Gateway y 2 hashes de chunks. Todo lo demás (diseño, textos, lógica) es igual.

**Cómo hacen cada página distinta:** *todo* sale de un JSON de configuración
(`GET /prod/page-data`) por cliente: nombre, logo, color, teléfonos, redes, pixeles,
portadas, rifas y ~25 flags (`m1`…`m25`). Cada cliente tiene su propio stack AWS
(API Gateway + Lambda + MongoDB — los IDs son ObjectId de Mongo — + bucket S3 para
imágenes) y su build se despliega en AWS Amplify (`amplifyUrl` en page-data).

Stack frontend observado: React 18, react-router v6, axios, MUI, react-helmet,
dayjs+timezone, browser-image-compression, Facebook Pixel, TikTok Pixel, GTM, jsPDF
(boleto descargable), lazy-loading por ruta.

---

## 2. Rutas públicas (generadas dinámicamente)

Fijas:

| Ruta | Página |
|---|---|
| `/` | Home: portadas (carrusel), botones "Ver disponibles" / "Sube tu pago", FAQ, contacto |
| `/inicio` | Home alternativa |
| `/pagos` | Métodos de pago (cuentas bancarias, OXXO, USA) |
| `/cerrado` | Rifa cerrada |
| `/agotados` | Boletos agotados |
| `/ruleta` | Ruleta / sorteo animado |
| `/qr` | Página para QR (redes) |
| `/aviso-privacidad` | Aviso de privacidad |
| `*` | 404 |

Por cada rifa (`raffleCollection`, ej. `S245`) se generan:

| Ruta | Página |
|---|---|
| `/S245-lista` (+ alias `/Ss245-lista`, y con `m21`: `/St245-`, `/Sp245-`, `/Sn245-`, `/Sv245-lista` para rastrear origen del tráfico) | **Lista de boletos** (núcleo) |
| `/S245-boleto?number=…` | Boleto digital individual (descargable) |
| `/S245-verificador` | Verificador: buscar por teléfono/número y subir comprobante |
| `/S245-gracias` | Página de gracias post-apartado |
| `/S245-pago-tarjeta` | Pago con tarjeta (si `m23`) |

Si la rifa ya pasó su fecha (`raffleDate < ahora`) o está en modo `SOLD_OUT` con
`isActive=false`, la ruta `-lista` redirige a `/cerrado`.

---

## 3. API del backend (observada en el código)

| Método | Endpoint | Uso |
|---|---|---|
| GET | `/page-data` | Config completa del sitio + rifas |
| GET | `/accounts` | Cuentas de pago `{type: card\|oxxo\|usa, bank, card, name, clabe, cuenta, address}` |
| GET | `/numbers?collection=S245[&sign=]` | **Lista completa** de boletos `[{number:"00001", selectedNumber:true}]` (60 000 items, 2.4 MB) |
| GET | `/numbers/random?collection=&maxNumbers=1000` | Boletos libres al azar (modo "big", >100k) |
| GET | `/numbers/query?collection=&matches=\|contains=&digits=` | Buscador de número |
| GET | `/contacts/public?search=<tel>&by=phone` | Autocompletar nombre/apellido/estado por teléfono; devuelve header `X-Reservation-Token` y bandera `blocked` |
| GET | `/ticket?number=<tel o núm>&collection=&cursor=&pageSize=` | Boletos de una persona (paginado por cursor) — verificador |
| POST | `/participant` | **Apartar boletos** |
| POST | `/upload/payment-image` (multipart) | 1) subir imagen → URL S3; 2) confirmar comprobante (`proofUrl`, `phone`, `collection`) |
| GET | `/phones?type=secondary&raffle=` | Teléfonos de WhatsApp de la rifa |
| GET | `/roulette?collection=` | Datos de ruleta |
| POST | `/payments/card/start\|hold\|confirm\|cancel` | Pago con tarjeta con "hold" temporal de boletos (+ `sendBeacon` cancel al cerrar pestaña) |

---

## 4. Modelo de datos (observado en `page-data` y respuestas)

**Sitio (tenant):** `pageName, logoImage, pageColor, invertColor, useAlternativePage,
facebookId, instagramId, whatsappChannelUrl, phoneCode, phones.primary[],
facebookPixelIds[], tikTokPixelIds[], googleTagManagerIds[], domain, covers[{imageUrl,
link}], paymentWarningText, winnerRaffles[], m1…m25`.

**Rifa:** `raffleCollection, raffleName, raffleTitle, totalTickets, numberOfDigits,
startFrom, type (direct|mixed|inverse), numberOfGifts[] (oportunidades), isSign
(signo zodiacal), isFreeTicket, prizeImages[], ticketPrizeImage, costDescription[{amount,
description}], priceText, datesContentHtml (HTML del premio/bonos), raffleDate,
raffleDateMode (DATE|SOLD_OUT), isActive, isReadyForSale, timeReserved,
reservedTicketMessage, secondaryPhones[], showSelected, showConfirmedSalesProgress,
rec1, rec2, extraText, extraMessage, freeTicketRedirectToWhatsapp, winnerName,
winnerTicketNumber, winnerImage`.

**Boleto (inferido de respuestas):** `number, selectedNumber (apartado), payed,
uploadedPayment, extraNumbers[], name, lastName, phone, state, groupId (folio),
fecha de apartado, comentario del administrador`.

Estados de un boleto: **Disponible → Apartado (no pagado) → Comprobante subido →
Pagado**. (Liberación por tiempo: `timeReserved` — inferido que lo hace el backend.)

### Flags `m1…m25` (mapeo observado en el código)

| Flag | Significado |
|---|---|
| m1 | Insignia "página verificada" ✔ |
| m2 | Rotar teléfonos en página de pagos |
| m3 | Formato de teléfono norte `(899) 757 0034` vs `(55) 12 34 56 78` |
| m4 | Mostrar link de WhatsApp en pagos |
| m5 | Mostrar folio |
| m8 | Estados de apartado (lista de estados de México permitidos) |
| m10 | Tras apartar, redirigir a página de gracias en vez de WhatsApp |
| m11 | Zona horaria para mostrar fecha de apartado (`"inactive"` = no) |
| m12 | Texto para boleto no pagado ("NO PAGADO") |
| m15 | Mostrar boletos apartados previos de ese teléfono en el mensaje |
| m16 | **Plantilla del mensaje de WhatsApp** (palabras clave abajo) |
| m18 | Subida de comprobantes activa |
| m20 | Ocultar fecha de apartado en el boleto |
| m21 | Alias de URL por fuente de tráfico |
| m23 | Pago con tarjeta activo |
| m24 | Mostrar "oportunidades" en la maquinita |
| m25 | Variante del home |
| m6, m7, m9, m13, m14, m17, m19, m22 | No usados por el frontend público → **inferido**: solo backend/panel (p.ej. m13 parece plantilla de mensaje "gracias + verificador", m14 un teléfono) |

---

## 5. Lógica de negocio clave (observada)

### 5.1 Lista de boletos (`/S245-lista`)
1. Carga `GET /numbers` → pinta cuadrícula: **blanco = disponible, negro = ocupado**.
   Si `showSelected=false` oculta los ocupados. Rifas ≥20 000 boletos usan viewport
   scrolleable; >100 000 usan modo "big" (solo 1000 al azar vía `/numbers/random`).
2. Buscador (`/numbers/query`, modo "contiene" o "exacto" con relleno de ceros).
3. **Maquinita de la suerte**: toma N números libres al azar.
4. Click en boleto → se agrega a la selección (local, no bloquea nada en el servidor).
5. Barra flotante con precio calculado y botón **Apartar**.

### 5.2 Precio por paquetes (algoritmo greedy)
`costDescription` = paquetes `{amount, description:"$118"}`. Para N boletos: ordena
paquetes de mayor a menor, toma tantos del más grande como quepan, luego el siguiente,
y el resto a precio unitario (paquete de 1). Así "15 por $885" aplica descuentos.

### 5.3 Oportunidades (números extra por boleto)
`numberOfGifts` = lista de offsets. Para cada boleto comprado se calculan números
extra según `type`:
- **direct**: `extra = gift + número` (relleno a N dígitos).
- **inverse**: alterna suma/resta según posición.
- **mixed**: fórmula con desbordamiento.
Ej. 60 000 emisiones + 1 oportunidad → boleto 00123 también juega con 60 123.

### 5.4 Apartado (flujo completo)
1. Modal: **teléfono (10 dígitos)** → al completar 10 dígitos llama
   `/contacts/public` (autollenado de nombre/apellido/estado; si `blocked` no deja
   apartar) y `/ticket` (boletos previos no pagados de ese teléfono).
2. Nombre, apellido, estado (lista de `m8`), signo si aplica.
3. `POST /participant` con `{collection, newContact, name, lastName, state,
   numbers:[{number, extraNumbers}], phone, group (tel. de WhatsApp asignado),
   groupId (folio), freeTicket, sign, fbp, fbc, currency, value, unitPrice, numItems,
   eventId}` + headers `X-Rid` y `X-Reservation-Token`.
4. Respuesta por número: ok, o `error:"taken"` → si hay `availableNumber` lo
   **reemplaza automáticamente** por otro libre; si no, lo marca RECHAZADO.
   ⇒ **La exclusividad la garantiza el servidor de forma atómica**, no el cliente.
5. Dispara eventos `CompleteRegistration` (FB Pixel/CAPI, TikTok, GA).
6. Destino según config: **WhatsApp** (por defecto), página de **gracias** (`m10`),
   o **boleto** (rifas gratis).

### 5.5 Mensaje de WhatsApp (plantilla `m16`)
Palabras clave reemplazadas: `ENTER` (salto), `RAFFLE`, `RESERVED` (folio + signo +
"N BOLETOS APARTADOS" + lista + reemplazos + rechazados + previos), `COMPLETENAME`,
`CPHONE`, `PRICES`, `PAYMENTS`, `EXTRAMESSAGE`, `RESERDATE`. Se abre
`api.whatsapp.com/send?phone=<lada+tel>&text=<mensaje>`.

### 5.6 Rotación de teléfonos de WhatsApp
Los `secondaryPhones` se reparten en 60 ranuras por **minuto del reloj**
(`slot = minuto actual`, round-robin). Cada minuto los apartados caen en otro
vendedor → reparte la carga entre varios WhatsApp.

### 5.7 Verificador y subida de comprobante
1. Buscar por teléfono o número → `GET /ticket` paginado.
2. Muestra boletos con estado (PAGADO / NO PAGADO / comprobante en revisión) y
   "comentario del administrador".
3. Subir comprobante: imagen comprimida en el navegador (máx 2 MB, 1600 px, JPG) →
   `POST /upload/payment-image` → URL S3 → segundo POST que liga `proofUrl` al
   teléfono y rifa (marca `uploadedPayment` en los boletos no pagados).
4. El administrador revisa y marca como **pagado** (panel, inferido).

### 5.8 Boleto digital
`/S245-boleto?number=` muestra el boleto con imagen del premio, datos del dueño,
estado (pagado / "NO PAGADO"), oportunidades; descargable (jsPDF / imagen).

---

## 6. UI/UX (observado)
- **Mobile-first**, un solo color de marca (`pageColor`) aplicado a header, botones,
  bordes; `invertColor` cambia texto claro/oscuro.
- Splash de carga con logo (Lotto Digital) hasta que cargan fuentes, logo y portada.
- Header fijo: "MÉTODOS DE PAGO" · logo + palomita verificada · "SUBE TU PAGO AQUÍ".
- Barra inferior fija "ÉSTOS SORTEOS SON SEGUROS" (link a lottodigital.mx/confianza)
  y botón flotante de WhatsApp.
- Lista: título, fecha, carrusel del premio, tabla de precios, HTML de bonos, botón
  de canal de WhatsApp, "HAZ CLICK ABAJO EN TU NÚMERO DE LA SUERTE", buscador,
  maquinita, cuadrícula de boletos.
- Footer: "Sitio desarrollado por Lotto Digital", aviso de privacidad.

## 7. Panel de administrador — **no observado**
No está en el bundle público ni enlazado desde los sitios (lottodigital.mx es Wix).
Está en un host privado con login. Sus funciones se **infieren** del modelo de datos:
editar configuración del sitio y flags, CRUD de rifas (premios, precios, fechas,
dígitos, oportunidades), portadas, cuentas de pago, teléfonos, ver/buscar boletos,
revisar comprobantes y marcar pagado, liberar apartados vencidos, bloquear contactos,
comentarios al participante, ganadores, ruleta, plantillas de mensajes.

## 8. Notas
- Cada sitio expone públicamente la lista completa de números (sin datos personales)
  y las cuentas de pago; los datos personales solo vuelven al buscar un teléfono.
- En México las rifas con fines de lucro requieren permiso de SEGOB (Dirección
  General de Juegos y Sorteos); conviene validarlo antes de operar.
