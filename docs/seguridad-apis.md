# Seguridad de APIs en Nexo: auditoría práctica

Fecha: 26 de noviembre de 2026. Alcance: revisión estática de `src/` en este repo. No es una prueba de penetración ni una revisión de infraestructura; las líneas son aproximadas y pueden moverse con el código. No se incluye ningún secreto real.

Objetivo: saber qué credenciales existen, quién las lee y qué falta antes de conectar Telegram, WhatsApp, Instagram, email, OpenRouter, S3 y webhooks salientes a cuentas reales.

## 1. Cómo fluyen hoy los secretos

### 1.1 Variables de entorno

`src/lib/env.ts:4-59` define `EnvSchema` con zod y valores por defecto; `env.ts:61` ejecuta `EnvSchema.parse(process.env)` y `env.ts:63-67` deriva `isProd`, `aiEnabled` y `approverChatIds`. Todos los secretos viven en `process.env` y se importan desde el servidor:

- JWT: `src/lib/auth.ts:15`.
- Clave de cifrado de canales: `src/lib/crypto.ts:16`.
- Telegram: `src/lib/env.ts:20-22`, leídos en `src/lib/channels/telegram.ts:9,93,146`.
- WhatsApp: `src/lib/env.ts:24-28`, leídos en `src/lib/channels/whatsapp.ts:6,38,157-159`.
- Instagram: `src/lib/env.ts:30-34`, leídos en `src/lib/channels/instagram.ts:3,20,26,73-74`.
- OpenRouter: `src/lib/env.ts:12`, `src/lib/env.ts:64` y `src/lib/ai.ts:226`.
- S3: `src/lib/storage.ts:15` (con `S3_ACCESS_KEY`/`S3_SECRET_KEY`).
- Ingesta y cron: `src/app/api/internal/ingest/route.ts:12` y `src/app/api/cron/tick/route.ts:12`.
- Webhooks salientes: `src/lib/dispatcher.ts:192,235-238`.

Punto importante: los defaults son secretos de desarrollo conocidos (`JWT_SECRET=dev-only-change-me`, `INGEST_TOKEN=dev-ingest-token`, `CRON_SECRET=dev-cron-secret`, S3 `nexo/nexo`, `SEED_OWNER_PASSWORD=nexo123`). zod los acepta sin distinción entre entornos.

### 1.2 Configuración cifrada de canal en base de datos

La tabla `channels` guarda un único blob cifrado en `encryptedConfig` (`src/db/schema.ts:83-91`). El flujo es:

1. La pantalla `/canales` envía `PUT /api/channels/[type]` (`src/app/api/channels/[type]/route.ts:5-18`).
2. `upsertChannel` (`src/lib/repository.ts:558-596`) fusiona la configuración nueva con la anterior y llama a `encryptConfig`.
3. `encryptConfig` (`src/lib/crypto.ts:19-25`) produce `v1.<iv>.<tag>.<ciphertext>` en base64url con AES-256-GCM; la clave es `sha256(JWT_SECRET)` (`crypto.ts:16`).
4. Los adapters leen el texto plano con `getChannelConfig` (`repository.ts:540-548`), que desencripta y nunca comprueba permisos por separado.
5. La UI solo recibe la máscara `••••••` para los campos `secret: true` (`repository.ts:505-538`, líneas 528-534). `isMaskedSecret` (`crypto.ts:61-63`) evita sobrescribir un secreto cuando el usuario no lo cambia (`repository.ts:581-586`).

### 1.3 Verificación de webhooks

- **Meta (WhatsApp e Instagram):** `verifyMetaSignature` (`src/lib/channels/support.ts:106-118`) calcula HMAC-SHA256 sobre el body crudo y compara `sha256=<hex>` con `safeEqual`. El body crudo se conserva en `readRawBody` (`support.ts:120-133`) o se clona en los routes (`whatsapp/route.ts:29-31`, `instagram/route.ts:25-27`). El secreto es `config.appSecret`, con fallback de WhatsApp a `config.accessToken` (`whatsapp.ts:20-22`) y de Instagram a `INSTAGRAM_APP_SECRET` (`instagram.ts:26`). El GET de verificación usa `hub.verify_token`.
- **Telegram:** el header `x-telegram-bot-api-secret-token` se compara con `safeEqual` en `telegram.ts:90-101`; el bot token viaja dentro de la URL de la Bot API (`telegram.ts:38-51`). La whitelist de aprobadores se lee de env y de la BD (`telegram.ts:61-70`) y se aplica en el callback (`telegram.ts:282-285`).
- **Token de aprobación de Telegram:** se envía en `callback_data` y en la BD solo se guarda su hash SHA-256 (`support.ts:90-92`, `telegram.ts:307-317`).
- **Ingesta interna:** cabecera `x-ingest-token` comparada directamente con `env.INGEST_TOKEN` (`src/app/api/internal/ingest/route.ts:11-12`).
- **Cron:** cabecera `Authorization: Bearer <CRON_SECRET>` comparada directamente (`src/app/api/cron/tick/route.ts:11-12`).
- **Webhooks salientes:** HMAC-SHA256 con `OUTBOUND_WEBHOOK_SECRET` en la cabecera `x-nexo-signature` (`src/lib/dispatcher.ts:235-243`).

### 1.4 Sesiones y cifrado

`signToken` y `verifyToken` (`src/lib/auth.ts:33-49`) firman JWT HS256 con `JWT_SECRET` y TTL de 7 días. El token viaja en la cookie `nexo_token` (`auth.ts:13`, `src/app/api/auth/login/route.ts:17-23`: `httpOnly`, `sameSite: lax`, `secure` en producción) o en `Authorization: Bearer` (`auth.ts:52-72`). `safeEqual` (`crypto.ts:54-58`) hashéa ambos lados antes de `timingSafeEqual`, y `decryptConfig` (`crypto.ts:28-46`) no propaga el error original para no filtrar fragmentos.

## 2. Inventario por herramienta

| Herramienta | Dónde se guarda | Quién lo lee | Cómo se rota | Riesgo si se filtra |
|---|---|---|---|---|
| Telegram, bot token | `channels.encryptedConfig` (clave `botToken`), fallback `TELEGRAM_BOT_TOKEN` | `telegram.ts:146,168,271` vía `callBot` | @BotFather `/revokeToken`, nuevo token en `/canales` y en env; luego `setWebhook` | Control total del bot: envío masivo, suplantación, lectura de mensajes |
| Telegram, webhook secret | `channels.verifyToken` cifrado o `TELEGRAM_WEBHOOK_SECRET` | `telegram.ts:93-100` | Nueva cadena aleatoria, `setWebhook` con `secret_token`, actualizar BD/env | Webhooks falsos; con whitelist y token de callback, el impacto baja, pero abre ruido e ingesta falsa |
| Telegram, `approverChatIds` | Campo de canal (no es secreto) y `TELEGRAM_APPROVER_CHAT_IDS` | `telegram.ts:62-70,282` | Editar la lista y quitar IDs antiguos | No es confidencial, pero una lista incompleta deja aprobadores sin acceso; vacía = nadie aprueba (fail-closed) |
| WhatsApp, app secret | `channels.appSecret` cifrado (no hay variable `WHATSAPP_APP_SECRET` en `env.ts`) | `whatsapp.ts:20-22,46` | Regenerar en Meta Business, actualizar el campo cifrado | Falsificación de `X-Hub-Signature-256` e inyección de mensajes en el inbox |
| WhatsApp, access token | `channels.accessToken` cifrado o `WHATSAPP_ACCESS_TOKEN` | `whatsapp.ts:159,179-186` | Token de System User con vigencia; revocar en Meta y actualizar BD/env | Envío de mensajes a costa de la cuenta y lectura de conversaciones |
| WhatsApp, verify token | `channels.verifyToken` cifrado o `WHATSAPP_VERIFY_TOKEN` | `whatsapp.ts:38`, `whatsapp/route.ts:15-17` | Cambiar en la configuración del webhook de Meta y en BD/env | Solo afecta al GET de verificación; permite completar el reto si se conoce |
| Instagram, app secret / access token / verify token | `channels.*` cifrados o `INSTAGRAM_APP_SECRET`, `INSTAGRAM_ACCESS_TOKEN`, `INSTAGRAM_VERIFY_TOKEN` | `instagram.ts:20-26,73-86` | Regenerar secret/token en Meta y repetir verificación del webhook | Firma falsa, envío de DMs como la página, lectura de mensajes |
| OpenRouter | `OPENROUTER_API_KEY` en env | `env.ts:64`, `ai.ts:226` | Nueva key en OpenRouter, actualizar entorno, vigilar `AI_MONTHLY_BUDGET_USD` (`env.ts:18`) | Coste ilimitado, abuso de la key y exposición de prompts en la factura |
| Email IMAP/SMTP | `EMAIL_IMAP_PASS`/`EMAIL_SMTP_PASS` en env y `imapPass` cifrado en BD | `env.ts:36-44`, `contracts.ts:47-57` | Contraseña de aplicación nueva; revocar la anterior en el proveedor | Lectura y envío con la identidad del buzón, phishing interno |
| S3 | `S3_ACCESS_KEY`/`S3_SECRET_KEY` en env (defaults `nexo/nexo`) | `storage.ts:15` | Credenciales IAM nuevas; rotar en el proveedor y en el entorno | Lectura, sobrescritura o borrado de adjuntos |
| JWT / sesiones | `JWT_SECRET` en env | `auth.ts:15`, `crypto.ts:16` | Rotar rompe todas las sesiones y deja ilegibles los `encryptedConfig` | Forja de sesiones de agente y descifrado de la configuración de canales |
| Ingesta y cron | `INGEST_TOKEN`, `CRON_SECRET` en env | `internal/ingest/route.ts:12`, `cron/tick/route.ts:12` | Cambiar en el servidor y en el cliente autorizado (puente del widget, Vercel Cron) | Inyección de mensajes y disparo manual del despachador/envíos |
| Webhooks salientes | `OUTBOUND_WEBHOOK_URL` y `OUTBOUND_WEBHOOK_SECRET` en env | `dispatcher.ts:192,235-243` | Nuevo secreto compartido y actualización en el receptor | Falsificación de eventos hacia el sistema receptor; URL manipulable = SSRF |
| Usuario inicial | `SEED_OWNER_PASSWORD` en env (default `nexo123`) | `src/db/seed.ts` | Cambiar contraseña del agente dueño y rotar la variable | Acceso administrativo inicial al CRM |

## 3. Lo que ya está bien

- Los secretos de canal **no se devuelven a la UI**: `repository.ts:528-534` sustituye el valor por `••••••`, y `repository.ts:581-586` conserva el anterior si el cliente reenvía la máscara.
- AES-256-GCM con IV aleatorio y tag de autenticidad (`crypto.ts:19-25,28-46`); el catch no filtra el error original (`crypto.ts:42-45`).
- HMAC de Meta sobre el body crudo, con comparación en tiempo constante (`support.ts:106-118`); Telegram también usa `safeEqual` (`telegram.ts:97`).
- Whitelist de chats aprobadores con fail-closed: sin IDs, no se notifica ni se aprueba (`telegram.ts:170-171,282-285`).
- El token de aprobación se guarda como hash, no en claro (`support.ts:90-92`, `telegram.ts:307-317`).
- La cookie de sesión es `httpOnly` y en producción `secure` (`src/app/api/auth/login/route.ts:17-23`).
- Los errores de API devuelven un mensaje genérico al cliente (`src/app/api/_lib/http.ts:43-48`).
- `hashToken` y `safeEqual` aplican hash SHA-256 antes de comparar, fijando la longitud (`crypto.ts:49-58`).

## 4. Gaps concretos del código actual

**P0 — autenticación de sesión efectivamente desactivada en producción.** `src/app/api/_lib/http.ts:26-40` llama a `verifyToken` pero ignora su resultado. `verifyToken` (`auth.ts:42-50`) **no lanza**, devuelve `null` cuando la firma es inválida; por tanto cualquier valor en la cookie `nexo_token` pasa `requireSession`. Esto expone `PUT /api/channels/[type]` y el resto de rutas que usen `requireSession`, es decir, permite escribir la configuración cifrada de los canales. Corrección: comprobar el `agentId` devuelto y responder 401 si es `null`.

**P1 — defaults inseguros sin validación de entorno.** `env.ts:5-10,49-50,56`: en producción, si alguien no define las variables, la app sigue arrancando con secretos públicamente conocidos. No hay una comprobación de arranque.

**P1 — un mismo secreto para dos dominios.** `JWT_SECRET` firma sesiones (`auth.ts:15`) y deriva la clave AES de los canales (`crypto.ts:16`). Rotarlo por una sospecha de filtración invalida las sesiones **y** hace ilegibles todos los `encryptedConfig`; además, si el JWT secret es débil, la clave de cifrado también lo es. Falta una clave de cifrado independiente y versionado de claves.

**P1 — comparaciones no constantes para tokens.** `instagram.ts:22` (`provided === expected`), `whatsapp/route.ts:17` e `instagram/route.ts:15` (`token === expected`), `internal/ingest/route.ts:12` y `cron/tick/route.ts:12` (`!==`). Telegram y el challenge de WhatsApp sí usan `safeEqual`. Con HMAC bien calculado el riesgo es bajo, pero la comparación debería ser uniforme.

**P1 — WhatsApp mezcla identidad y firma.** `whatsapp.ts:20-22` usa `accessToken` como secretos de firma si falta `appSecret`. Rotar el token de envío rompe la verificación de webhooks y viceversa; además un token con permisos de envío no debería ser la clave de HMAC. Exigir `appSecret` en producción.

**P1 — access token de Instagram en el cuerpo de la petición.** `instagram.ts:85` envía `access_token` dentro del JSON; cualquier proxy o log de request lo captura. Meta acepta `Authorization: Bearer ...`, como ya hace WhatsApp (`whatsapp.ts:182`).

**P2 — logging sin redacción.** `src/app/api/_lib/http.ts:47` hace `console.error("[api]", message)`. Un `ZodError` puede incluir valores recibidos en el mensaje; las URLs de `callBot` contienen el bot token (`telegram.ts:43`). No hay capa central de redacción de secretos. Aquí entra `redactSecrets`.

**P2 — HTTPS no exigido.** `APP_URL` (`env.ts:8`) y `S3_ENDPOINT` (`env.ts:46`) tienen defaults `http://localhost`. No hay validación de esquema en producción; Telegram y Meta exigen URLs HTTPS públicas.

**P2 — widget con solo `Origin`.** `src/app/api/widget/message/route.ts:18-21` y `web.ts:16-22`: si `allowedOrigins` está vacío, se acepta todo; y la cabecera `Origin` se puede falsificar fuera del navegador. No hay rate limiting. Es controls de UX, no autenticación.

**P2 — credenciales sin separar.** Un solo `DATABASE_URL` (`env.ts:5`) para lectura y escritura, un solo par S3 (`env.ts:49-50`) y un solo token de Meta para firmar y enviar. No hay scopes mínimos ni cuentas de solo lectura.

**P2 — rotación sin solapamiento.** `src/db/schema.ts:83-91` no guarda versión de clave ni fecha de rotación; al cambiar un secreto no hay periodo de gracia para re-cifrar. `pendingEdits` (`telegram.ts:202-205`) es un mapa en memoria: en serverless con varias instancias la edición puede perderse (limitación ya documentada en el código).

**Documentación desactualizada (fuera de este alcance):** `docs/canales.md:5` afirma que los route handlers `/api/webhooks/*` todavía no están implementados; sí lo están.

## 5. Checklist antes de conectar APIs reales

### Rotación y arranque

- [ ] Generar cada secreto con al menos 32 bytes aleatorios (`openssl rand -hex 32`) y nunca reutilizar el mismo valor en dos entornos.
- [ ] Llamar a `requireConfigured` al arrancar para `JWT_SECRET`, `INGEST_TOKEN`, `CRON_SECRET` y, con `productionOnly = true`, para los tokens de cada canal. Ejemplo (ilustrativo, no aplicado en este cambio):
  ```ts
  import { requireConfigured } from "@/lib/secrets";
  requireConfigured("JWT_SECRET", process.env.JWT_SECRET ?? "");
  requireConfigured("INGEST_TOKEN", process.env.INGEST_TOKEN ?? "");
  requireConfigured("TELEGRAM_BOT_TOKEN", process.env.TELEGRAM_BOT_TOKEN ?? "", true);
  ```
- [ ] Publicar un endpoint de diagnóstico interno que devuelva solo `safeEnvSummary()`; verificar que jamás incluya valores.
- [ ] Separar `ENCRYPTION_KEY` de `JWT_SECRET` y re-cifrar `encryptedConfig` antes de rotar el JWT; guardar versión de clave para poder rotar con solapamiento.
- [ ] Rotar secretos con ventana de gracia: crear el nuevo, desplegar, cambiar en el proveedor, comprobar tráfico y revocar el viejo.

### Whitelist de `chat_id`

- [ ] Rellenar `TELEGRAM_APPROVER_CHAT_IDS` o el campo `approverChatIds` con IDs numéricos verificados; en producción, exigir que la lista no esté vacía.
- [ ] Mantener el fail-closed actual (`telegram.ts:170-171,282-285`) y auditar cada aprobación con `recordAudit` (`telegram.ts:250,326`).
- [ ] Quitar IDs de personas que salgan del equipo en la misma rotación en que se cambia el bot token.

### HTTPS

- [ ] `APP_URL` debe ser `https://...` en producción; las URLs de webhook registradas en BotFather y Meta deben ser HTTPS y públicas.
- [ ] `S3_ENDPOINT`, `OUTBOUND_WEBHOOK_URL` y cualquier URL de adjunto bajo HTTPS; validar certificados (no desactivar TLS).
- [ ] Marcar la cookie `nexo_token` con `secure` (ya hecho en `login/route.ts:20`) y servir todo el CRM solo por HTTPS.

### No logging de secretos

- [ ] Envolver `message` en `src/app/api/_lib/http.ts:47` con `redactSecrets(message, secretosConocidos)`.
- [ ] Nunca loguear `req.url` completo en rutas de Telegram: el bot token va en la URL (`telegram.ts:43`).
- [ ] Nunca hacer `JSON.stringify(config)`, ni imprimir `process.env`, ni incluir secretos en mensajes de error devueltos al cliente.
- [ ] Usar `maskSecretValue` para cualquier ayuda visual; el valor completo solo en el formulario de configuración, nunca en un log ni en una respuesta.
- [ ] Si los webhooks salientes incluyen payloads en logs, redactar también `OUTBOUND_WEBHOOK_SECRET` y los tokens de los eventos.

### Separación de credenciales de lectura y escritura

- [ ] Base de datos: usuario de aplicación con permisos mínimos y usuario separado de solo lectura para reportes; `DATABASE_URL` no debe ser superusuario.
- [ ] Meta: System User con `whatsapp_business_messaging` para enviar; un único permiso adicional (`whatsapp_business_management`) solo si se gestionan plantillas; app secret exclusivamente para HMAC.
- [ ] S3: política que permita `PutObject` para subir adjuntos y `GetObject` prefirmado para leerlos; rotar el par de claves.
- [ ] OpenRouter: key distinta por entorno con límite de gasto; no compartir la key de producción con desarrollo ni con herramientas de prueba.
- [ ] No reutilizar el JWT de agente como token de ingesta ni el `OUTBOUND_WEBHOOK_SECRET` como verify token de Meta.

### Qué NO hacer con un token en el frontend

- [ ] No definir variables `NEXT_PUBLIC_*` con secretos: Next las incrusta en el JavaScript del navegador.
- [ ] No devolver `env` ni configuración descifrada en props, JSON de SSR, endpoints públicos ni mensajes de error.
- [ ] No guardar tokens en `localStorage`, `sessionStorage` ni en cookies sin `httpOnly`; la cookie del agente ya es `httpOnly`.
- [ ] No poner tokens en query strings, hashes, URLs de imágenes ni herramientas de analítica: quedan en historial, referrers y logs.
- [ ] No pegar `botToken`, `accessToken`, `INGEST_TOKEN` ni `appSecret` en el snippet del widget. El widget llama a `/api/widget/message` (`widget/message/route.ts:8-38`), que no necesita credenciales en el navegador; cualquier puente debe añadir el token en servidor.
- [ ] No tratar el `Origin` como autenticación de API: es información de contexto, fácil de falsificar con `curl`.
- [ ] No reenviar el JWT de un agente a webhooks externos ni usarlo para aprobar desde Telegram: los callbacks ya tienen su propio token con hash en BD.

## 6. Uso de las utilidades nuevas

`src/lib/secrets.ts` es de servidor y no importa valores de `env.ts` en tiempo de ejecución (solo su tipo), de modo que un import accidental desde cliente no arrastra secretos.

- `redactSecrets(texto, secretos)`: limpieza de logs, cubre el valor literal y sus formas codificadas en URL (incluido hexadecimal en minúsculas y `%20` → `+`).
- `safeEnvSummary()`: diagnóstico con `set`/`missing`/`placeholder` por variable; detecta `PEGA_AQUÍ`, `cambia-esto`, `dev-only`, `nexo123` y los defaults del repo.
- `requireConfigured(nombre, valor, productionOnly)`: fallo rápido con mensaje claro; en producción rechaza también los defaults de desarrollo.
- `maskSecretValue(valor)`: deja únicamente los cuatro caracteres finales y nunca muestra secretos de cuatro caracteres o menos.

Los tests correspondientes están en `tests/secrets.test.ts` y no hacen red ni lectura de archivos.

## 7. Límites

No se han modificado credenciales, desplegado nada ni tocado archivos fuera de `docs/seguridad-apis.md`, `src/lib/secrets.ts` y `tests/secrets.test.ts`. Los problemas P0/P1 requieren cambios en `http.ts`, `env.ts`, `crypto.ts` y los adapters; están descritos con su ubicación para que se atiendan en su propio cambio.
