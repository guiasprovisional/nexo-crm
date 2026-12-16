# Integrar Nexo CRM con n8n

Revisado el 2026-12-15 contra el código del repositorio y la documentación de n8n.
El workflow de [`n8n-workflow.json`](./n8n-workflow.json) **no se ha importado ni ejecutado** en un n8n real.

## 1. Qué es n8n

Una herramienta de automatización de flujos. Un *workflow* es una cadena de *nodos*: uno dispara
(un webhook, un horario) y los demás actúan (llamar una API, filtrar, transformar, usar IA).

Es *fair-code* (Sustainable Use License), no "open source" según la OSI: puedes usarlo gratis para
los fines internos de tu negocio, personales o no comerciales. No puedes ofrecer n8n a tus clientes
para que conecten sus cuentas y creen workflows. Si vas a vender el CRM con n8n dentro, revisa la
[licencia](https://docs.n8n.io/n8n-community-license/community-license).

## 2. Opciones y costo

| Opción | Precio (facturación anual) | Ejecuciones al mes | Quién lo opera |
|---|---|---|---|
| Community (autoalojado) | Licencia gratis; pagas tu servidor | Sin cuota publicada que yo haya encontrado | Tú |
| Cloud, prueba | Gratis 14 días, sin tarjeta | 1 000 en total | n8n |
| Cloud Starter | 20 €/mes | 2 500 | n8n |
| Cloud Pro | 50 €/mes | 10 000 | n8n |
| Business (solo autoalojado) | 667 €/mes | 40 000 | Tú |
| Enterprise (Cloud o propio) | A cotizar | A medida | Según contrato |

- Fuente: [n8n.io/pricing](https://n8n.io/pricing/). La página mostró euros con pago anual; el precio
  mensual y los impuestos no quedaron confirmados.
- Una **ejecución** es una corrida completa del workflow, tenga los nodos que tenga. Aquí, cada
  mensaje entrante del CRM gasta una.
- Al terminar la [prueba de Cloud](https://docs.n8n.io/manage-cloud/cloud-free-trial/) sin contratar,
  n8n borra la instancia (tienes 90 días para descargar tus workflows).
- Community [no incluye](https://docs.n8n.io/deploy/host-n8n/community-edition-features) variables
  personalizadas, entornos, secretos externos, proyectos de equipo, SSO, compartir workflows ni
  control de versiones con Git. Registrarla gratis añade carpetas y depuración en el editor.

**Cuál elegir.** Para probar: Docker en tu equipo, gratis. Para producción: Cloud si no quieres
administrar un servidor; Community en un VPS si puedes encargarte de HTTPS, respaldos y
actualizaciones.

### Autoalojar

Desde n8n 3.0 solo se instala con Docker (`npm`/`npx` ya
[no tienen soporte](https://docs.n8n.io/changelog/v30-breaking-changes)). El 2026-12-15 la
[guía de Docker](https://docs.n8n.io/deploy/host-n8n/install-options/install-with-docker) indicaba
3.6.4 como estable.

Este repositorio ya trae el servicio en `docker-compose.yml`:

```powershell
docker compose --profile optional up -d n8n
# Editor en http://localhost:5678
```

- El volumen guarda la base de datos y la **clave de cifrado** de las credenciales. No lo borres.
- En un servidor: dominio con HTTPS, variable `WEBHOOK_URL` con la URL pública y respaldos. La
  [guía con Docker Compose](https://docs.n8n.io/deploy/host-n8n/install-options/install-using-docker-compose)
  pide al menos 4 GB de RAM y 2 vCPU para su instalación completa.

## 3. Cómo encajan

```text
Cliente escribe
  -> CRM guarda el mensaje y encola el evento "message.created"
  -> /api/cron/tick lo entrega                      (CRM -> n8n, firmado con HMAC)
  -> n8n verifica la firma y consulta el modo       (n8n -> CRM, Bearer)
  -> n8n crea una propuesta "pending"               (n8n -> CRM, Bearer)
  -> una persona aprueba en la bandeja del CRM
  -> el CRM envía el mensaje al cliente
```

**El paso del tick es el que suele faltar**: ver la sección 7.

## 4. Preparar el CRM

Variables de entorno (en `.env.local` o en Vercel; en Vercel hay que volver a desplegar):

| Variable | Para qué |
|---|---|
| `N8N_WEBHOOK_TOKEN` | Bearer que n8n manda al CRM. Vacía, los endpoints responden `503`. |
| `OUTBOUND_WEBHOOK_URL` | Production URL del nodo Webhook de n8n. Vacía, no se encola ningún evento. |
| `OUTBOUND_WEBHOOK_SECRET` | Clave de la firma HMAC. Define siempre una si defines la URL: el código no la exige. |
| `CRON_SECRET` | Bearer de `/api/cron/tick`. |

Para generar un secreto en PowerShell (uno distinto por variable):

```powershell
$b = New-Object byte[] 32
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
[Convert]::ToBase64String($b)
```

### Qué URL usar

| Escenario | CRM llama a n8n en | n8n llama al CRM en |
|---|---|---|
| CRM local (`npm run dev`) y n8n en Docker Desktop | `http://localhost:5678/webhook/nexo-crm-evento` | `http://host.docker.internal:3000` |
| CRM en Vercel y n8n Cloud | `https://TU-INSTANCIA.app.n8n.cloud/webhook/nexo-crm-evento` | `https://TU-DOMINIO.vercel.app` |
| CRM en Vercel y n8n propio | `https://n8n.TU-DOMINIO.com/webhook/nexo-crm-evento` | `https://TU-DOMINIO.vercel.app` |

Un servicio en internet no puede llamar a tu `localhost`. En Linux, `host.docker.internal` requiere
añadir `extra_hosts: ["host.docker.internal:host-gateway"]` al servicio. Si activaste la protección
SSRF de n8n (viene desactivada), tienes que permitir ese destino local.

## 5. Importar el workflow

Requiere n8n 2.7 o posterior (nodo Crypto versión 2).

1. Crea un workflow y en el menú de tres puntos elige
   [**Import JSON** / **Import from File**](https://docs.n8n.io/build/manage-workflows/export-and-import).
2. Crea una credencial [**Bearer Auth**](https://docs.n8n.io/integrations/builtin/credentials/httprequest)
   con el valor de `N8N_WEBHOOK_TOKEN` (solo el token). Selecciónala en los dos nodos HTTP.
3. Crea una credencial [**Crypto**](https://docs.n8n.io/integrations/builtin/credentials/crypto) con
   `OUTBOUND_WEBHOOK_SECRET` en **Hmac Secret**. Selecciónala en *Calcular firma HMAC*.
4. Cambia `https://TU-CRM.example.com` en los dos nodos HTTP.
5. Copia la **Production URL** del nodo Webhook en `OUTBOUND_WEBHOOK_URL` y reinicia o redespliega el CRM.
6. Pulsa **Publish**. La Test URL (`/webhook-test/...`) solo escucha unos 2 minutos tras
   *Listen for test event*.

Qué hace: recibe el evento, comprueba la firma, confirma con el CRM que la conversación sigue en
modo automático y crea una propuesta con un texto fijo. Para redactar con IA, sustituye el valor de
`text` en *Preparar propuesta* por la salida de un nodo de IA.

El contenido de los mensajes queda en el historial de ejecuciones de n8n. Si no quieres conservarlo,
desactiva el guardado de ejecuciones correctas en los ajustes del workflow.

No pongas secretos en `$env` ni escritos dentro de los nodos:
[n8n bloquea `$env` por defecto](https://docs.n8n.io/deploy/host-n8n/configure-n8n/basic-configuration/use-environment-variables/security).
Por eso el `n8n-crm-integration.json` de la raíz, que usa `$env.N8N_WEBHOOK_TOKEN`, no funciona con
la configuración por defecto. Tampoco verifica la firma ni consulta el modo actual.

## 6. n8n llama al CRM (nodo HTTP Request)

En el nodo [HTTP Request](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.httprequest):
*Authentication* = **Generic Credential Type**, *Generic Auth Type* = **Bearer Auth**.
Con **Header Auth** es igual: nombre `Authorization`, valor `Bearer TU_TOKEN`.

### 6.1 Estado de una conversación

```text
GET /api/automations/conversations/{conversationId}
Authorization: Bearer <N8N_WEBHOOK_TOKEN>
```

```json
{ "data": { "automationMode": "automatic", "status": "open", "priority": "normal", "labels": [] } }
```

No devuelve contacto ni mensajes. Errores: `401 INVALID_N8N_TOKEN`, `404 NOT_FOUND`, `503 NOT_CONFIGURED`.

### 6.2 Proponer una respuesta

```text
POST /api/automations/reply
Authorization: Bearer <N8N_WEBHOOK_TOKEN>
Content-Type: application/json

{ "conversationId": "UUID", "text": "1 a 4000 caracteres", "dedupeKey": "opcional, hasta 190" }
```

| Respuesta | Significado |
|---|---|
| `201` `{ approvalId, conversationId, status: "pending", requiresHumanApproval: true }` | Propuesta creada |
| `200` `{ approvalId, duplicate: true }` | Ya existía una con esa clave |
| `400 INVALID_REPLY` / `BODY_INVALID` | Cuerpo inválido |
| `401 INVALID_N8N_TOKEN` | Token incorrecto |
| `404 NOT_FOUND` | La conversación no existe |
| `409 HUMAN_MODE` | Una persona tomó el control; en n8n aparece como ejecución fallida |
| `503 NOT_CONFIGURED` | Falta `N8N_WEBHOOK_TOKEN` |

Todas van dentro de `{ "data": ... }` o `{ "error": { "code", "message" } }`.

- La propuesta **caduca a los 30 minutos** (fijo en esta ruta).
- Sin `dedupeKey`, la clave sale de conversación + texto: un texto fijo solo se propondría **una vez
  por conversación**. Con `n8n-<message_id>` hay una por mensaje.
- Las propuestas de n8n se aprueban **en la bandeja web**. No llegan botones a Telegram.

### 6.3 Probar desde PowerShell

```powershell
$base = "http://localhost:3000"
$h = @{ Authorization = "Bearer TU_N8N_WEBHOOK_TOKEN" }
$id = "ID_DE_CONVERSACION"

Invoke-RestMethod "$base/api/automations/conversations/$id" -Headers $h

$body = @{ conversationId = $id; text = "Propuesta de prueba"; dedupeKey = "prueba-001" } | ConvertTo-Json
Invoke-RestMethod -Method Post "$base/api/automations/reply" -Headers $h -ContentType "application/json; charset=utf-8" -Body $body
```

### 6.4 El resto de la API (claves `nexo_...`)

Un `owner` o `admin` crea claves en **Integraciones**. Se envían igual (`Authorization: Bearer nexo_...`),
tienen rol `admin` y un límite de 120 solicitudes por minuto e IP. Sirven para contactos,
conversaciones, oportunidades, etc. (lista en [`API_DOCUMENTATION.md`](../../API_DOCUMENTATION.md)),
pero **no** para `/api/automations/*`.

**No uses una clave `nexo_...` en este flujo.** Con ella n8n podría aprobar sus propias propuestas
(`POST /api/approvals/{id}/approve`) o enviar mensajes directos (`POST /api/conversations/{id}/messages`),
sin ninguna persona de por medio.

## 7. El CRM llama a n8n (nodo Webhook)

### 7.1 Qué envía

Solo por **mensajes entrantes**, con `OUTBOUND_WEBHOOK_URL` ya configurada cuando llegan:

```text
POST <OUTBOUND_WEBHOOK_URL>
Content-Type: application/json
x-nexo-signature: sha256=<HMAC-SHA256 en hexadecimal del cuerpo exacto>
```

```json
{
  "event": "message.created",
  "contact_id": "UUID",
  "conversation_id": "UUID",
  "message_id": "UUID",
  "channel": "web",
  "direction": "incoming",
  "automation_mode": "automatic",
  "content": "texto del mensaje",
  "created_at": "2026-01-01T12:00:00.000Z",
  "delivery_id": "UUID",
  "attempt": 1,
  "sent_at": "2026-01-01T12:00:01.000Z"
}
```

En el nodo [Webhook](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook):

- *Authentication* = **None**. El CRM no manda `Authorization`, así que Header Auth lo rechazaría.
  La protección es la firma.
- Opción **Raw Body** activada y HMAC calculado sobre el binario `data` con el nodo
  [Crypto](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.crypto). No firmes el
  JSON reconstruido: el orden de los campos puede cambiar.
- Responder **Immediately**: el CRM espera como máximo 10 segundos.
- Si la firma no coincide, el workflow se detiene en el primer filtro (el CRM ya recibió `200`).

### 7.2 Cuándo lo envía: hay que programar el tick

Los eventos **solo salen al llamar** `GET /api/cron/tick`. En `vercel.json` está programado **una vez
al día** (00:00 UTC) y en local no hay cron. Sin algo más frecuente, n8n se entera hasta un día tarde.
(Los mensajes aprobados en el CRM sí se intentan enviar al momento.)

```powershell
Invoke-RestMethod "http://localhost:3000/api/cron/tick" -Headers @{ Authorization = "Bearer TU_CRON_SECRET" }
```

Para automatizarlo:

1. **Cron externo** o Vercel Pro (cambiando el horario de `vercel.json`). Recomendado con n8n Cloud.
2. **Otro workflow de n8n**: [Schedule Trigger](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.scheduletrigger)
   + HTTP Request con una credencial Bearer que lleve `CRON_SECRET`. En Cloud cada disparo cuenta:

   | Cada | Ejecuciones en 30 días |
   |---|---|
   | 1 minuto | 43 200 (supera Starter y Pro) |
   | 5 minutos | 8 640 (supera Starter) |
   | 30 minutos | 1 440 |

   Ten en cuenta que `CRON_SECRET` también autoriza `/api/auth/bootstrap` en producción.

Cada tick entrega hasta 10 eventos. Un evento fallido se reintenta en ticks siguientes, hasta 5 intentos.

### 7.3 Probar el webhook sin el CRM

Pulsa *Listen for test event* y, en PowerShell:

```powershell
$secreto = "TU_OUTBOUND_WEBHOOK_SECRET"
$url = "http://localhost:5678/webhook-test/nexo-crm-evento"
$json = '{"event":"message.created","conversation_id":"ID_DE_CONVERSACION","message_id":"prueba-001","automation_mode":"automatic","content":"mensaje de prueba"}'

$hmac = New-Object System.Security.Cryptography.HMACSHA256
$hmac.Key = [Text.Encoding]::UTF8.GetBytes($secreto)
$bytes = [Text.Encoding]::UTF8.GetBytes($json)
$firma = -join ($hmac.ComputeHash($bytes) | ForEach-Object { $_.ToString("x2") })

Invoke-RestMethod -Method Post $url -ContentType "application/json" -Headers @{ "x-nexo-signature" = "sha256=$firma" } -Body $bytes
```

### 7.4 Prueba completa

1. Envía un mensaje desde el widget web del CRM.
2. Llama al tick.
3. Revisa la ejecución en n8n.
4. Aprueba la propuesta en la bandeja antes de 30 minutos.

## 8. Lo que falta en el código

| Tema | Efecto |
|---|---|
| El cron solo corre una vez al día | Los eventos a n8n se retrasan sin un tick externo. |
| `/api/automations/reply` no avisa a Telegram | Hay que mirar la bandeja; `API_DOCUMENTATION.md` dice lo contrario. |
| Las claves `nexo_...` no tienen permisos por alcance | Una clave puede aprobar y enviar sin revisión humana. |
| `createApproval` prefiere el email como destinatario en canales que no son Telegram | En WhatsApp o Instagram, si el contacto tiene email guardado, la respuesta aprobada iría dirigida al email y previsiblemente fallaría. |
| Una respuesta `4xx` de n8n no es definitiva | La entrega se marca `failed`, pero el tick la vuelve a tomar hasta 5 intentos. |
| No hay API para n8n que lea el historial | n8n solo recibe el texto del mensaje que disparó el evento. |
| La IA interna y n8n son independientes | Si una regla usa `reply_with_ai`, puede haber dos propuestas para el mismo mensaje. |

## 9. Fuentes

Consultadas el 2026-12-15.

- Precios y planes: <https://n8n.io/pricing/>
- Cloud o autoalojado: <https://docs.n8n.io/choose-n8n/>
- Prueba de Cloud: <https://docs.n8n.io/manage-cloud/cloud-free-trial/>
- Funciones de Community: <https://docs.n8n.io/deploy/host-n8n/community-edition-features>
- Licencia: <https://docs.n8n.io/n8n-community-license/community-license>
- Docker: <https://docs.n8n.io/deploy/host-n8n/install-options/install-with-docker>
- Docker Compose: <https://docs.n8n.io/deploy/host-n8n/install-options/install-using-docker-compose>
- Cambios de 3.0: <https://docs.n8n.io/changelog/v30-breaking-changes>
- Cambios de 2.0: <https://docs.n8n.io/changelog/v20-breaking-changes>
- Variables de seguridad: <https://docs.n8n.io/deploy/host-n8n/configure-n8n/basic-configuration/use-environment-variables/security>
- Webhook: <https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook>
- HTTP Request: <https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.httprequest>
- Credenciales HTTP: <https://docs.n8n.io/integrations/builtin/credentials/httprequest>
- Nodo Crypto: <https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.crypto>
- Credencial Crypto: <https://docs.n8n.io/integrations/builtin/credentials/crypto>
- Schedule Trigger: <https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.scheduletrigger>
- Importar y exportar: <https://docs.n8n.io/build/manage-workflows/export-and-import>
