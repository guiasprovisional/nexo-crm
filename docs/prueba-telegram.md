# Prueba de Telegram en clase (Nexo)

Guía para probar el canal de Telegram de Nexo en dos niveles: **simulado** (sin token, sin base de datos y sin red) y **real** (con bot propio, base de datos y dominio público).

> Regla permanente: **nunca pegues el token del bot ni el secret del webhook en el chat de la clase, en un issue, en un correo ni en el repositorio**. Si un token se expone, revócalo con `/revoke` en @BotFather y genera uno nuevo. En las capturas y en los comandos de esta guía el token se muestra siempre como `***`.

## Qué se va a observar

El flujo completo del canal es este:

1. **Mensaje entrante.** Telegram envía un `update` a `{APP_URL}/api/webhooks/telegram`. El adapter verifica el header `X-Telegram-Bot-Api-Secret-Token` y convierte el mensaje a formato canónico; el núcleo lo guarda en la conversación.
2. **Aprobación pendiente.** El orquestador de IA crea una `ai_action` y una `approval` en estado `pending`. El bot envía al aprobador el texto propuesto con tres botones: Aprobar / Editar / Rechazar. En la base de datos solo se guarda el **hash** del token del callback, nunca el token.
3. **Callback.** Al pulsar Aprobar, Telegram envía un `callback_query`. El adapter valida: whitelist del chat, que la aprobación siga `pending` y sin expirar, y que el token coincida con su hash. Si pasa, decide la aprobación y encola un `outbound_message` con el texto aprobado.
4. **Mensaje enviado.** El dispatcher (`sendDueMessages`) toma la cola, llama a `sendMessage` de la Bot API y marca el mensaje como `sent` con su `externalMessageId`. El botón deja de mostrar el spinner porque se llama a `answerCallbackQuery`.

En clase, sin token ni base de datos, los pasos 1 a 4 se recorren con el test simulado. Con token y base de datos, se recorren de verdad.

---

## Parte A: preparación (sin red)

### 1. Crear el bot con @BotFather

1. Abre una conversación con **@BotFather** en Telegram.
2. Envía `/newbot`.
3. Escribe el nombre visible del bot (por ejemplo, `Nexo Pruebas Clase`).
4. Escribe un username único que termine en `bot` (por ejemplo, `nexo_pruebas_clase_bot`).
5. BotFather devuelve un token con forma `123456:ABC...`. **Guárdalo solo en tu gestor de secretos o en `.env.local`** (que está en `.gitignore`). Nunca lo compartas.

Si necesitas regenerarlo, envía `/token` a BotFather y selecciona el bot. El token anterior deja de funcionar.

### 2. Obtener el `chat_id` del aprobador

BotFather **no** entrega chat IDs. Usa una de estas dos opciones:

- **Opción sencilla:** escribe al bot y, en la misma conversación, consulta **@userinfobot**. Devuelve tu ID numérico; en un chat privado, `chat.id` y `from.id` coinciden. Ese número es el `chat_id`.
- **Opción con la Bot API:** con el webhook todavía no registrado, consulta `getUpdates` después de enviar un mensaje al bot:

```bash
curl -sS "https://api.telegram.org/bot***/getUpdates"
```

En la respuesta, lee `result[0].message.chat.id`. Sustituye `***` por el token **en tu terminal local**, nunca en un documento compartido. Cuando registres el webhook, `getUpdates` dejará de estar disponible (Telegram responde `409`): es normal.

### 3. Configurar el canal Telegram en `/canales`

En la pantalla `/canales`, activa Telegram y completa exactamente estos tres campos (son las `key` de `CHANNEL_META.telegram` en `src/lib/contracts.ts`):

| Campo en `/canales` | Valor | Origen |
|---|---|---|
| `botToken` | Token del bot | @BotFather → `/newbot` |
| `approverChatIds` | `123456789` (varios separados por coma) | `chat.id` del paso 2 |
| `verifyToken` | Cadena aleatoria propia | La generas tú; debe coincidir con `secret_token` |

El `verifyToken`/`secret_token` solo admite letras (`A-Z`, `a-z`), dígitos, guion bajo (`_`) y guion medio (`-`), entre 1 y 256 caracteres. Un UUID sirve. No uses espacios ni símbolos.

Además, completa `.env.local` con las mismas credenciales para el script y el servidor:

```dotenv
APP_URL=http://localhost:3000
TELEGRAM_BOT_TOKEN=PEGA_AQUÍ_EL_TOKEN_DE_BOTFATHER
TELEGRAM_WEBHOOK_SECRET=EL_MISMO_VALOR_QUE_VERIFY_TOKEN
TELEGRAM_APPROVER_CHAT_IDS=123456789
```

En producción, `APP_URL` debe ser la URL pública HTTPS de Nexo. La whitelist efectiva es la unión de `TELEGRAM_APPROVER_CHAT_IDS` y el campo `approverChatIds` guardado en `/canales`: un chat que no esté en ninguno de los dos **no podrá aprobar**.

**Qué debe observarse:** los campos secretos aparecen enmascarados al guardar. Si `approverChatIds` queda vacío, nadie puede aprobar y las propuestas expiran sin respuesta.

---

## Parte B: prueba simulada en clase (sin token y sin BD)

No hace falta configurar nada. Comprueba primero que los tests pasan:

```bash
npx vitest run tests/telegram-e2e.test.ts
```

El archivo `tests/telegram-e2e.test.ts` recorre el flujo completo con los adapters y el dispatcher reales, pero con el núcleo y la Bot API simulados:

- un `update` de Telegram se verifica y se convierte a mensaje canónico;
- el ingesto simulado deja una aprobación `pending` ligada a una `ai_action`;
- `notifyTelegramApproval` genera el `callback_data` real con el token codificado;
- `handleTelegramCallback` comprueba whitelist, expiración y hash del token;
- `sendDueMessages` envía el texto aprobado por una Bot API falsa y marca el mensaje como `sent`.

También comprueba tres reglas de seguridad: un chat fuera de whitelist no aprueba, un callback expirado no aprueba, y el token no aparece en los logs ni en los eventos capturados.

### Modo `--dry-run` del script

Con o sin variables de entorno, ejecuta:

```bash
node scripts/telegram-e2e.mjs --dry-run
```

El modo `--dry-run` es el predeterminado: **no hace ninguna petición de red**. Imprime:

- un chequeo de las cuatro variables necesarias (`TELEGRAM_BOT_TOKEN`, `APP_URL`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_APPROVER_CHAT_IDS`), con los valores reemplazados por `***`;
- el plan exacto: `setWebhook` → `sendMessage` → esperar aprobación → `deleteWebhook` → `getUpdates` → `setWebhook` de nuevo;
- los comandos `curl` listos para copiar, con token y secret enmascarados.

Si falta alguna variable, el script termina con código `1`, pero imprime el plan igual: eso es lo esperado en la clase de hoy.

---

## Parte C: prueba real (cuando haya base de datos y token)

Requisitos previos:

- Base de datos migrada y con seed aplicado (`npm run db:push` y el seed del proyecto).
- Bot creado, `/canales` configurado y `.env.local` completo.
- `APP_URL` públicamente accesible por HTTPS (Telegram no acepta `localhost` ni IPs privadas en `setWebhook`). En local, usa un túnel HTTPS y copia esa URL en `APP_URL`.

### 1. Registrar el webhook y el secret

Sustituye `***` por el token y `<SECRETO>` por el mismo valor de `verifyToken`:

```bash
curl -sS -X POST "https://api.telegram.org/bot***/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://TU-DOMINIO/api/webhooks/telegram","secret_token":"<SECRETO>","allowed_updates":["message","callback_query"]}'
```

Comprueba el registro:

```bash
curl -sS "https://api.telegram.org/bot***/getWebhookInfo"
```

**Qué debe observarse:** `"ok": true`, la URL correcta en `url` y `"has_custom_certificate": false`. Si `pending_update_count` no baja, Telegram está reintentando entregas anteriores.

### 2. Probar el flujo desde el bot

Envía un mensaje de texto al bot desde el chat permitido. Debe ocurrir, en orden:

1. El mensaje aparece en el inbox de Nexo (el servidor respondió `200` al webhook).
2. Si la IA está habilitada, llega al chat el mensaje con el teclado Aprobar / Editar / Rechazar.
3. Al pulsar **Aprobar**, el botón deja de girar: se llamó a `answerCallbackQuery`.
4. La propuesta pasa a `approved` y el texto se envía al destinatario de la conversación; en la BD, el `outbound_message` queda en `sent`.

Si solo quieres verificar que el bot responde y que el callback llega, usa el script completo:

```bash
node scripts/telegram-e2e.mjs --live
node scripts/telegram-e2e.mjs --live --timeout-ms=120000
```

El modo `--live` registra el webhook, envía un mensaje de prueba con un botón, espera a que una persona pulse el botón y verifica el callback. Como Telegram devuelve `409` en `getUpdates` mientras el webhook está activo, el script **desactiva temporalmente el webhook** para poder leer el callback por long polling y **lo vuelve a registrar al terminar**, incluso si hay error. Durante esa ventana la aplicación no recibe updates: por eso el flujo completo de aprobación se observa con el webhook activo, fuera de esa ventana.

**Qué debe observarse:** `Webhook registrado`, `Mensaje de prueba enviado al chat ...`, `Callback verificado ... Prueba completada.` y, al final, `Webhook restaurado.`

---

## Fallos comunes

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| `401` en el webhook de Nexo (`INVALID_SIGNATURE`) | Falta o no coincide el header `X-Telegram-Bot-Api-Secret-Token` | Comprueba que `secret_token` de `setWebhook` sea exactamente igual a `verifyToken` de `/canales` (o a `TELEGRAM_WEBHOOK_SECRET`). Solo se permiten letras, dígitos, `_` y `-`. |
| `401 Unauthorized` en la Bot API | Token equivocado o revocado | Genera uno nuevo con `/token` en @BotFather y actualízalo en `/canales` y `.env.local`. No lo reenvíes a ningún chat. |
| `403 Forbidden: bot was blocked by the user` | El destinatario bloqueó al bot o nunca inició conversación | Pide a la persona que escriba al bot primero y que lo desbloquee. |
| `403` al pulsar Aprobar (`No tienes permiso para aprobar.`) | El `chat_id` no está en la whitelist | Añade el ID a `approverChatIds` en `/canales` o a `TELEGRAM_APPROVER_CHAT_IDS`. Recuerda que se unen ambas listas. |
| Timeout al esperar el callback | Nadie pulsó el botón, o el mensaje se envió a otro chat | Verifica el chat de prueba, aumenta `--timeout-ms` y revisa `getUpdates`. |
| `409 Conflict: can't use getUpdates while webhook is active` | Webhook registrado intentando usar long polling | Es el comportamiento normal. Usa el script, que hace `deleteWebhook` → `getUpdates` → `setWebhook`. No dejes el webhook borrado al terminar. |
| Webhook no verificado / no llegan updates | URL incorrecta, HTTP en lugar de HTTPS, o dominio inalcanzable | Revisa `getWebhookInfo`, confirma que la URL termina en `/api/webhooks/telegram` y que responde `GET` con `{ "data": { "endpoint": "telegram", "status": "ready" } }`. |
| Llega el mensaje pero no aparece el teclado de aprobación | `botToken` vacío, whitelist vacía o IA deshabilitada | Comprueba los tres campos del canal y que `OPENROUTER_API_KEY` y `AI_ENABLED` permitan proponer respuestas. |
| El botón responde `La propuesta expiró. Genera una nueva.` | Pasaron más de `AI_PROPOSAL_TTL_MINUTES` minutos | Genera una nueva propuesta; el `callback_token` caduca con la aprobación. |

---

## Ejercicio para alumnos

1. Crea tu bot con @BotFather y obtén tu `chat_id` con @userinfobot. **No publiques ninguno de los dos valores en el chat de la clase.**
2. Configura los tres campos del canal Telegram en `/canales` y las cuatro variables en `.env.local`.
3. Ejecuta `node scripts/telegram-e2e.mjs --dry-run` y explica, con tus palabras, para qué sirve cada uno de los cinco comandos `curl` que imprime.
4. Ejecuta `npx vitest run tests/telegram-e2e.test.ts` y señala en qué línea del test se comprueba que un chat fuera de whitelist no aprueba.
5. Reflexión final: ¿por qué la base de datos guarda el hash del token y no el token? ¿Qué pasaría si el token viajara sin codificar en `callback_data`?

Entregable sugerido: una captura del `--dry-run` con los valores enmascarados y una frase que responda a la pregunta 5. **Sin tokens visibles.**

---

## Referencias del código

- Adapter y callbacks: `src/lib/channels/telegram.ts`
- Codificación del `callback_data` y helpers: `src/lib/channels/support.ts`
- Route del webhook: `src/app/api/webhooks/telegram/route.ts`
- Cola de envío: `src/lib/dispatcher.ts`
- Campos de configuración: `src/lib/contracts.ts` (`CHANNEL_META.telegram`)
- Variable de entorno de ejemplo: `.env.example`
- Documentación general de canales: `docs/canales.md`
