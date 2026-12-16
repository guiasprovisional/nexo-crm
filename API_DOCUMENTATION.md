# API de Nexo CRM

Documentación de los routes que **realmente existen** en `src/app/api/**/route.ts`.
Todas las respuestas correctas tienen la forma `{ "data": ... }`; los errores,
`{ "error": { "code", "message", "details" } }` con un código HTTP.

- **Base local:** `http://localhost:3000`
- **Base en producción:** la URL real se obtiene al desplegar en Vercel (no hay una URL fija en este repo). En los ejemplos se usa `$NEXO_URL`.

---

## 1. Autenticación

| Credencial | Cómo se envía | Dónde se usa |
|---|---|---|
| **Sesión de agente (JWT HS256, 7 días)** | Cookie `nexo_token` (httpOnly, SameSite=Lax, Secure en producción) **o** `Authorization: Bearer <JWT>` | Todos los endpoints del dashboard. El JWT es el que `POST /api/auth/login` escribe en la cookie; para usarlo como Bearer, lee el valor de `nexo_token` de tu jar de cookies. En cada petición se exige que el agente exista y esté activo. |
| `CRON_SECRET` | `Authorization: Bearer $CRON_SECRET` | `GET /api/cron/tick` y, **solo en producción**, `POST /api/auth/bootstrap`. |
| `INGEST_TOKEN` | Header `x-ingest-token: $INGEST_TOKEN` | `POST /api/internal/ingest`. |
| `N8N_WEBHOOK_TOKEN` | `Authorization: Bearer $N8N_WEBHOOK_TOKEN` | `GET /api/automations/conversations/[id]` y `POST /api/automations/reply`. Si la variable está vacía responden `503 NOT_CONFIGURED`. |
| `API_ACCESS_TOKEN` | `Authorization: Bearer $API_ACCESS_TOKEN` | **Solo lectura** (`GET`): `/api/contacts`, `/api/contacts/[id]`, `/api/contacts/[id]/notes`, `/api/conversations/[id]`, `/api/labels`, `/api/opportunities`, `/api/agents`, `/api/teams`, `/api/integrations`. Vacía, queda desactivado. |
| `X-Telegram-Bot-Api-Secret-Token` | Header con el secreto configurado en el canal Telegram (`verifyToken` en BD, respaldo `TELEGRAM_WEBHOOK_SECRET`) | `POST /api/webhooks/telegram`. |
| `X-Hub-Signature-256` | Firma HMAC-SHA256 del body crudo con el `appSecret` del canal (respaldo `accessToken`) | `POST /api/webhooks/whatsapp` y `/api/webhooks/instagram`. |
| `hub.mode` / `hub.verify_token` / `hub.challenge` | Query string | `GET /api/webhooks/whatsapp` y `/api/webhooks/instagram` (verificación de Meta). |
| **Público** | Sin credencial | `GET /api/health`, `POST /api/auth/login`, `POST /api/auth/logout`, `POST /api/widget/message` (origin allowlist opcional), `GET /api/stream` con `visitorId`. |

**Mínimo privilegio del token de API:** no actúa en nombre de ningún agente ni tiene rol de
`owner`/`admin`. No puede escribir nada (`403 FORBIDDEN`), y por tanto tampoco aprobar ni
rechazar propuestas. Los endpoints que no aparecen en su fila responden `401`.

**Roles:** cambiar la configuración de un canal, borrar contactos y leer la auditoría
exige una sesión con rol `owner` o `admin`.

### Claves de API para integraciones (n8n, Meta Muse)

Un `owner` o `admin` las crea y revoca en **Integraciones**. La clave completa se muestra una sola vez; en la base solo queda su SHA-256.

- **URL base:** la de tu despliegue (`$NEXO_URL`, también visible en Integraciones).
- **Cabecera:** `Authorization: Bearer nexo_…`. Sin cookie ni `Origin`.
- **Permisos:** rol `admin` (nunca `owner`). Clave desconocida o revocada: `401`. Límite: 120 solicitudes por minuto e IP (`429 RATE_LIMITED`).
- **Auditoría:** el actor es `api-key:<nombre> (<id>)`; cada escritura deja además una entrada `api_key.request`.

| Endpoint | Métodos |
|---|---|
| `/api/contacts` | GET, POST |
| `/api/contacts/[id]` | GET, PATCH, DELETE |
| `/api/contacts/[id]/notes` | GET, POST |
| `/api/notes/[id]` | DELETE |
| `/api/conversations` | GET |
| `/api/conversations/[id]` | GET, PATCH |
| `/api/conversations/[id]/messages` | POST |
| `/api/approvals` | GET |
| `/api/approvals/[id]/approve`, `/api/approvals/[id]/reject` | POST |
| `/api/labels` | GET, POST |
| `/api/labels/[id]` | PATCH, DELETE |
| `/api/opportunities` | GET, POST |
| `/api/opportunities/[id]` | PATCH, DELETE |
| `/api/channels` | GET |
| `/api/channels/[type]` | PUT |
| `/api/agents`, `/api/teams`, `/api/integrations` | GET |
| `/api/stats`, `/api/analytics`, `/api/audit`, `/api/stream` | GET |
| `/api/classification` | GET |
| `/api/classification/run` | POST |
| `/api/ai/chat`, `/api/ai/suggest`, `/api/ai/summarize`, `/api/ai/translate` | POST |

**No** sirven para `/api/api-keys`, `/api/assistant`, `/api/knowledge` (requieren sesión) ni para `/api/automations/*` (usan `N8N_WEBHOOK_TOKEN`).

**Atención:** una clave puede aprobar propuestas de IA y enviar mensajes sin que intervenga una persona. Un `POST` a `/messages` cuenta como respuesta humana y pasa la conversación a modo humano. Entrega claves solo a integraciones de confianza.

```bash
curl -sS "$NEXO_URL/api/contacts?limit=10" -H "Authorization: Bearer $NEXO_API_KEY"
```

### Códigos de error habituales

| Código | HTTP | Significado |
|---|---|---|
| `UNAUTHORIZED` | 401 | Falta sesión JWT válida, token de cron/ingest inválido, o agente inactivo o borrado. |
| `FORBIDDEN` | 403 | Rol insuficiente, o intento de escritura con `API_ACCESS_TOKEN`. |
| `FORBIDDEN` | 401 | Bootstrap en producción sin `Bearer $CRON_SECRET`. |
| `NOT_CONFIGURED` | 503 | Integración sin token configurado (n8n, cron). |
| `BODY_INVALID` | 400 | El cuerpo no es JSON válido. |
| `INVALID_*` / `NOT_FOUND` | 400 / 404 | Validación Zod fallida / recurso inexistente. |
| `INTERNAL_ERROR` | 500 | Error no controlado (revisar Runtime Logs). |

---

## 2. Endpoints

### 2.1 Públicos y de sistema

| Método | Ruta | Auth | Parámetros / body | `data` | Errores |
|---|---|---|---|---|---|
| GET | `/api/health` | Pública | — | `{ status:"ok", service:"nexo", time }` | — |
| POST | `/api/auth/login` | Pública | `{ email, password }` | `{ id, name, role }` + cookie `nexo_token` | `MISSING_CREDENTIALS` 400, `INVALID_CREDENTIALS` 401, `INTERNAL_ERROR` 500 si hay secretos de ejemplo en producción |
| POST | `/api/auth/logout` | Pública | — | `{ loggedOut:true }` (borra la cookie) | — |
| POST | `/api/auth/bootstrap` | Pública en dev; **Bearer `CRON_SECRET` en producción** | — | `{ bootstrapped:true }` (seed idempotente: workspace `nexo`, owner `owner@nexo.local`, canal web) | `FORBIDDEN` 401, `INSECURE_CONFIG` 503 |
| GET | `/api/cron/tick` | Bearer `CRON_SECRET` | — | `{ sent, failed, unknown, skipped, expired, webhooksDelivered, slaWarnings, errors[] }` | `UNAUTHORIZED` 401 |
| POST | `/api/widget/message` | Pública; origin allowlist opcional | `{ visitorId?, name?, email?, text, page? }` | `{ conversationId, messageId, created, widgetTitle }` **202** | `INVALID_BODY` 400, `ORIGIN_NOT_ALLOWED` 403 |
| POST | `/api/internal/ingest` | `x-ingest-token` | `CanonicalMessage` (ver `src/lib/contracts.ts`) | `{ conversationId, messageId, created }` **202** | `UNAUTHORIZED` 401 |

### 2.2 Dashboard (cookie `nexo_token` o Bearer JWT)

| Método | Ruta | Parámetros / body | `data` | Errores |
|---|---|---|---|---|
| GET | `/api/stats` | — | `{ open, pending, resolved, messagesToday, pendingApprovals, avgFirstResponseMin }` | 401 |
| GET | `/api/contacts` | `?search=&stage=&limit=` (limit por defecto 200, máx. 500) | `ContactView[]` | 401 |
| POST | `/api/contacts` | `{ displayName, externalId?, email?, phone?, lifecycleStage?, attributes? }` | `{ contact, possibleDuplicates: string[] }` **201** | `INVALID_CONTACT` 400, `DUPLICATE_EXTERNAL_ID` 409 |
| GET | `/api/contacts/[id]` | — | `ContactView` | `NOT_FOUND` 404, 401 |
| PATCH | `/api/contacts/[id]` | Campos de contacto (partial; `externalId` no se actualiza) | `{ contact, possibleDuplicates }` | `INVALID_CONTACT` 400, `NOT_FOUND` 404 |
| DELETE | `/api/contacts/[id]` | Solo `owner`/`admin` | `{ id, deleted:true }` | `FORBIDDEN` 403, `NOT_FOUND` 404 |
| GET | `/api/contacts/[id]/notes` | — | `NoteView[]` | 401 |
| POST | `/api/contacts/[id]/notes` | `{ body }` (1–4000 chars) | `NoteView` **201** | `INVALID_NOTE` 400 |
| DELETE | `/api/notes/[id]` | — | `{ id, deleted:true }` | `NOT_FOUND` 404 |
| GET | `/api/conversations` | `?status=&channel=&limit=` (limit por defecto 100) | `ConversationView[]` | 401 |
| GET | `/api/conversations/[id]` | — | `{ conversation, messages: MessageView[], actor:{id,name} }` | `NOT_FOUND` 404 |
| PATCH | `/api/conversations/[id]` | `{ status?, priority?, assigneeAgentId?, automationMode?, labels? }` | `ConversationView` | `INVALID_PATCH` 400, `NOT_FOUND` 404 |
| POST | `/api/conversations/[id]/messages` | `{ text }` (respuesta de un humano) | `MessageView` **202** | `EMPTY_MESSAGE` 400, `NOT_FOUND` 404, `RECIPIENT_MISSING` 422 |
| GET | `/api/approvals` | `?status=` (por defecto `pending`) | `ApprovalView[]` | 401 |
| POST | `/api/approvals/[id]/approve` | `{ editedText? }` | `{ id, status:"approved" }` | `NOT_FOUND` 404, `ALREADY_DECIDED` 409, `EXPIRED` 410, `EMPTY_TEXT` 400 |
| POST | `/api/approvals/[id]/reject` | — | `{ id, status:"rejected" }` | `NOT_FOUND` 404, `ALREADY_DECIDED` 409 |
| GET | `/api/labels` | — | `LabelView[]` | 401 |
| POST | `/api/labels` | `{ name, color:"#RRGGBB" }` | `LabelView` **201** | `INVALID_LABEL` 400 |
| PATCH | `/api/labels/[id]` | `{ name?, color? }` | `LabelView` | `INVALID_LABEL` 400, `NOT_FOUND` 404 |
| DELETE | `/api/labels/[id]` | — | `{ id, deleted:true }` | `NOT_FOUND` 404 |
| GET | `/api/agents` | — | `AgentView[]` | 401 |
| GET | `/api/teams` | — | `TeamView[]` (con `members`) | 401 |
| GET | `/api/opportunities` | — | `OpportunityView[]` | 401 |
| POST | `/api/opportunities` | `{ contactId, title, stage?, value?, currency?, ownerAgentId?, expectedCloseAt?, notes? }` | `OpportunityView` **201** | `INVALID_OPPORTUNITY` 400, `CONTACT_NOT_FOUND` 404 |
| PATCH | `/api/opportunities/[id]` | Igual que arriba excepto `contactId` (partial) | `OpportunityView` | `INVALID_OPPORTUNITY` 400, `NOT_FOUND` 404 |
| DELETE | `/api/opportunities/[id]` | — | `{ id, deleted:true }` | `NOT_FOUND` 404 |
| GET | `/api/integrations` | — | `{ integrations, webhookSecretConfigured, apiTokenConfigured, n8nTokenConfigured }` | 401 |
| GET | `/api/channels` | — | `ChannelView[]` (secretos enmascarados como `••••••`) | 401 |
| PUT | `/api/channels/[type]` | Solo `owner`/`admin`. `{ config:{ ... } }` (`type` ∈ `web,telegram,email,whatsapp,instagram`) | `{ type, saved:true }` | `FORBIDDEN` 403, `UNKNOWN_CHANNEL` 404, `INVALID_CONFIG` 400 |
| GET | `/api/audit` | Solo `owner`/`admin`. `?limit=` (por defecto 100) | `AuditLogView[]` | 401, `FORBIDDEN` 403 |
| GET | `/api/stream` | Sin `visitorId`: exige sesión. Con `visitorId`: público, solo eventos de ese visitante | `text/event-stream` (SSE) | `UNAUTHORIZED` 401, `INVALID_VISITOR` 400 |

`ConversationView` incluye `automationMode: "automatic" | "human"`. Los estados de
oportunidad son `new, contacted, interested, quote_sent, negotiation, won, lost`.
Las definiciones exactas de los view types están en `src/lib/contracts.ts`.

### 2.3 Webhooks e integraciones

| Método | Ruta | Auth | Body / parámetros | `data` | Errores |
|---|---|---|---|---|---|
| POST | `/api/webhooks/telegram` | `X-Telegram-Bot-Api-Secret-Token` | Update de Telegram (`update_id`, `message` o `callback_query`) | `{ duplicate:true }` o `{ handled:"callback_query"|"edited_approval" }` o `{ ingested:n }` | `CHANNEL_NOT_CONFIGURED` 503, `INVALID_SIGNATURE` 401 |
| GET | `/api/webhooks/telegram` | Pública | — | `{ endpoint:"telegram", status:"ready" }` | — |
| GET | `/api/webhooks/whatsapp` | `hub.verify_token` | `?hub.mode=subscribe&hub.verify_token=...&hub.challenge=...` | `text/plain` con el challenge (no `{data}`) | `VERIFICATION_FAILED` 403 |
| POST | `/api/webhooks/whatsapp` | `X-Hub-Signature-256` | Payload de Meta Cloud API | `{ ingested:n }` | `CHANNEL_NOT_CONFIGURED` 503, `INVALID_SIGNATURE` 401 |
| GET | `/api/webhooks/instagram` | `hub.verify_token` | Igual que WhatsApp | `text/plain` con el challenge | `VERIFICATION_FAILED` 403 |
| POST | `/api/webhooks/instagram` | `X-Hub-Signature-256` | Payload de Instagram Graph API | `{ ingested:n }` | `CHANNEL_NOT_CONFIGURED` 503, `INVALID_SIGNATURE` 401 |
| GET | `/api/automations/conversations/[id]` | Bearer `N8N_WEBHOOK_TOKEN` | — | `{ automationMode, status, priority, labels }` (nada más: ni contacto ni mensajes) | `INVALID_N8N_TOKEN` 401, `NOT_CONFIGURED` 503, `NOT_FOUND` 404 |
| POST | `/api/automations/reply` | Bearer `N8N_WEBHOOK_TOKEN` | `{ conversationId, text, dedupeKey? }` | `{ approvalId, conversationId, status:"pending", requiresHumanApproval:true }` **201**; duplicado: `{ approvalId, duplicate:true }` **200** | `INVALID_N8N_TOKEN` 401, `NOT_CONFIGURED` 503, `INVALID_REPLY` 400, `NOT_FOUND` 404, `HUMAN_MODE` 409 |

**Importante:** ninguna propuesta de n8n se envía sola. `/api/automations/reply`
crea una aprobación `pending` con expiración de 30 min; un humano la decide en
`/api/approvals/[id]/approve` o desde los botones de Telegram. Si la conversación
está en modo `human`, n8n recibe `409 HUMAN_MODE`.

---

## 3. Ejemplos curl reales

Sustituye `$NEXO_URL`, `$NEXO_URL_REAL`, los IDs y los secretos por tus valores.

### 3.1 Login (guarda la cookie)

```bash
curl -sS -c nexo-cookies.txt -X POST "$NEXO_URL/api/auth/login" \
  -H 'Content-Type: application/json' \
  -d '{"email":"owner@nexo.local","password":"TU_PASSWORD_DEL_OWNER"}'
# -> {"data":{"id":"...","name":"Owner","role":"owner"}}
```

Las siguientes peticiones usan `-b nexo-cookies.txt`. Alternativamente, extrae
`nexo_token` del jar y usa `-H "Authorization: Bearer $JWT"`.

### 3.2 Crear contacto

```bash
curl -sS -b nexo-cookies.txt -X POST "$NEXO_URL/api/contacts" \
  -H 'Content-Type: application/json' \
  -d '{"displayName":"Ana López","email":"ana@example.com","phone":"+525512345678","lifecycleStage":"lead"}'
# -> {"data":{"contact":{"id":"...","displayName":"Ana López",...},"possibleDuplicates":[]}}
```

`possibleDuplicates` son IDs de contactos con el mismo email/teléfono/nombre;
la creación **no se bloquea**, el operador decide.

### 3.3 PATCH de conversación (cambiar modo y prioridad)

```bash
curl -sS -b nexo-cookies.txt -X PATCH "$NEXO_URL/api/conversations/CONVERSATION_ID" \
  -H 'Content-Type: application/json' \
  -d '{"status":"pending","priority":"high","automationMode":"human","labels":["VIP"]}'
# -> {"data":{"id":"...","status":"pending","automationMode":"human","labels":["VIP"],...}}
```

`automationMode:"human"` impide que n8n proponga respuestas para esa conversación.

### 3.4 Respuesta de n8n al CRM (crea aprobación, nunca envía)

```bash
curl -sS -X POST "$NEXO_URL/api/automations/reply" \
  -H "Authorization: Bearer $N8N_WEBHOOK_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"CONVERSATION_ID","text":"Hola, ¿en qué podemos ayudarte?","dedupeKey":"n8n-MESSAGE_ID"}'
# -> {"data":{"approvalId":"...","conversationId":"...","status":"pending","requiresHumanApproval":true}}
```

Antes de proponer, n8n puede consultar el estado actual de la conversación:

```bash
curl -sS "$NEXO_URL/api/automations/conversations/CONVERSATION_ID" \
  -H "Authorization: Bearer $N8N_WEBHOOK_TOKEN"
# -> {"data":{"automationMode":"automatic","status":"open","priority":"normal","labels":[]}}
```

### 3.5 Webhook de Telegram (simular un update)

```bash
curl -sS -X POST "$NEXO_URL/api/webhooks/telegram" \
  -H 'Content-Type: application/json' \
  -H "X-Telegram-Bot-Api-Secret-Token: $TELEGRAM_WEBHOOK_SECRET" \
  -d '{"update_id":123456,"message":{"message_id":10,"date":1764763200,"chat":{"id":987654321},"from":{"id":987654321,"first_name":"Ana"},"text":"Hola"}}'
# -> {"data":{"ingested":1}}
```

Repetir el mismo `update_id` devuelve `{"data":{"duplicate":true}}`: el dedupe
se hace en la tabla `event` con clave `telegram:update:<update_id>`.

### 3.6 Bootstrap en producción

```bash
curl -sS -X POST -H "Authorization: Bearer $CRON_SECRET" "$NEXO_URL/api/auth/bootstrap"
# -> {"data":{"bootstrapped":true}}
```

---

## 4. Evento hacia n8n y firma HMAC

Cuando entra un mensaje **inbound**, `src/lib/repository.ts` encola un evento
`solo si OUTBOUND_WEBHOOK_URL está configurado`. El dispatcher
(`src/lib/dispatcher.ts`) hace la petición HTTP con reintentos.

### 4.1 Contrato JSON

```json
{
  "event": "message.created",
  "contact_id": "uuid-del-contacto",
  "conversation_id": "uuid-de-la-conversacion",
  "message_id": "uuid-del-mensaje",
  "channel": "web",
  "direction": "incoming",
  "automation_mode": "automatic",
  "content": "Texto que escribió el contacto",
  "created_at": "2026-12-03T12:00:00.000Z",
  "delivery_id": "uuid-de-la-entrega",
  "attempt": 1,
  "sent_at": "2026-12-03T12:00:01.234Z"
}
```

| Campo | Origen |
|---|---|
| `event`, `contact_id`, `conversation_id`, `message_id`, `channel`, `direction`, `automation_mode`, `content`, `created_at` | payload persistido en `event` al ingestar el mensaje. |
| `delivery_id` | `webhookDelivery.id` (una fila por intento de entrega). |
| `attempt` | Número de intento, de 1 a 5. |
| `sent_at` | ISO 8601 generado en el momento del envío. |

`automation_mode` viaja en `human` cuando la conversación está en modo humano:
el workflow de ejemplo (`n8n-crm-integration.json`) filtra y solo propone
respuesta si `automation_mode == "automatic"`.

### 4.2 Firma

Cada POST incluye el header:

```text
x-nexo-signature: sha256=<HMAC_SHA256>
```

donde `<HMAC_SHA256>` es el HMAC-SHA256 en hexadecimal del **body exacto**
(`JSON.stringify` del objeto anterior) usando `OUTBOUND_WEBHOOK_SECRET` como clave.
Verificación en n8n/shell:

```bash
BODY='{"event":"message.created","contact_id":"...","delivery_id":"...","attempt":1,"sent_at":"..."}'
FIRMA=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$OUTBOUND_WEBHOOK_SECRET" -hex | awk '{print $2}')
echo "x-nexo-signature: sha256=$FIRMA"
```

Reintentos: backoff `2^(intento-1)` segundos, máximo 5 intentos. Un `4xx` o
llegar al intento 5 marca la entrega como `failed` (permanente). Si n8n responde
`2xx`, la entrega pasa a `delivered`.

---

## 5. Comportamiento transverse

- **Dedupe:** mensajes por `externalMessageId`, eventos por `dedupeKey`, updates
  de Telegram por `update_id`, aprobaciones por hash de `callbackTokenHash`,
  salidas por `idempotencyKey`. Un webhook repetido no duplica datos.
- **Human-in-the-loop:** la IA y n8n solo escriben aprobaciones. El `dispatcher`
  es el único que envía, y solo después de una decisión humana.
- **SSE en `/api/stream`:** eventos `message.created`, `conversation.updated`,
  `approval.created`, `approval.decided` (y heartbeats `: ping`). Con `visitorId`
  solo se reenvían eventos etiquetados para ese visitante. En Vercel la UI usa
  polling como fallback porque la instancia puede cambiar entre peticiones.
- **Errores de validación:** los esquemas Zod viven en `src/lib/contracts.ts`;
  los `details` de `INVALID_*` traen `parsed.error.flatten()`.
