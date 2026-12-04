# Checklist de despliegue de Nexo en Vercel

Procedimiento ordenado para llevar Nexo a Vercel. Documento de trabajo: **no se ha ejecutado ningún despliegue al prepararlo**. Marca cada casilla solo cuando la comprobación haya terminado. Los comandos listados aparecen en `README.md`, `package.json` o `docs/despliegue-vercel.md`.

---

## 0. Prerrequisitos

- [ ] Repositorio con Git y acceso a un proyecto de Vercel.
- [ ] CLI de Vercel instalada (`npm i -g vercel`, según `README.md`) y sesión iniciada.
- [ ] Node 24 y npm disponibles.
- [ ] Dominio definitivo decidido: `https://<dominio>` (HTTPS obligatorio para webhooks).
- [ ] Cuenta de un proveedor de Postgres serverless del Marketplace: Neon o Supabase. Vercel Postgres clásico ya no está disponible para proyectos nuevos.
- [ ] Comprobaciones locales en verde: `npm install`, `npm run typecheck`, `npm test`, `npm run build`.
- [ ] Sin secretos de ejemplo en el repositorio. `.gitignore` ya excluye `.env` y `.env.local`; `.env.example` solo contiene plantillas.

---

## 1. Crear la base de datos

- [ ] Crear la base en **Neon** o **Supabase**. Si es Neon, elegir región en la costa este de EE. UU. para alinear con `regions: ["iad1"]` de `vercel.json` (Washington D.C.).
- [ ] Obtener **dos cadenas de conexión**:
  - `DATABASE_URL`: la *pooled*. En Neon, hostname con `-pooler`; en Supabase, shared pooler en modo transacción, puerto `6543`. La usa la app en runtime.
  - `DIRECT_URL`: la conexión directa. La usan las migraciones y herramientas como `pg_dump` o `pg_restore`.
- [ ] Confirmar que el cliente de base usa un solo pool por módulo con `max: 1` y `prepare: false` (requisito del pooler en modo transacción).
- [ ] No usar `LISTEN/NOTIFY`, `SET` de sesión ni locks de sesión sobre la cadena pooled.

---

## 2. Configurar las variables desde `.env.example`

Copiar los bloques de `.env.example` en Vercel: **Project → Settings → Environment Variables**. Aplicarlos a **Production** y, si se van a hacer pruebas, a **Preview**.

Clasificación usada en la tabla:

- **Obligatoria**: necesaria para el núcleo de Nexo.
- **Opcional**: solo hace falta si el canal o la función correspondiente está activo.
- **Secreta**: credencial o token; configurarla como variable protegida, nunca en el código ni en logs.

| Bloque | Variable | Clasificación | Valor y nota en producción |
|---|---|---|---|
| Núcleo | `DATABASE_URL` | Obligatoria + secreta | Cadena **pooled** de Neon/Supabase |
| Núcleo | `DIRECT_URL` | Obligatoria + secreta | Cadena **directa**; solo migraciones |
| Núcleo | `JWT_SECRET` | Obligatoria + secreta | Cadena larga y aleatoria; sustituir `dev-only-change-me` |
| Núcleo | `APP_URL` | Obligatoria | `https://<dominio-final>` |
| Núcleo | `INGEST_TOKEN` | Obligatoria + secreta | Aleatorio; sustituir `dev-ingest-token` |
| Núcleo | `CRON_SECRET` | Obligatoria + secreta | Aleatorio; sustituir `dev-cron-secret` |
| IA | `OPENROUTER_API_KEY` | Opcional + secreta | Key real; necesaria si `AI_ENABLED=true` |
| IA | `OPENROUTER_MODEL` | Opcional | `openai/gpt-4o-mini` por defecto |
| IA | `EMBEDDING_MODEL` | Opcional | `openai/text-embedding-3-small` por defecto |
| IA | `AI_ENABLED` | Opcional | `true` o `false` |
| IA | `AI_MAX_TOKENS` | Opcional | `600` por defecto |
| IA | `AI_PROPOSAL_TTL_MINUTES` | Opcional | `30` por defecto; afecta al diseño del cron |
| IA | `AI_MONTHLY_BUDGET_USD` | Opcional | `10` por defecto |
| Telegram | `TELEGRAM_BOT_TOKEN` | Opcional + secreta | Token de BotFather |
| Telegram | `TELEGRAM_WEBHOOK_SECRET` | Opcional + secreta | Debe coincidir con el `secret_token` enviado a `setWebhook` |
| Telegram | `TELEGRAM_APPROVER_CHAT_IDS` | Opcional | IDs numéricos separados por coma; whitelist obligatoria |
| WhatsApp | `WHATSAPP_PHONE_NUMBER_ID` | Opcional | Panel de Meta |
| WhatsApp | `WHATSAPP_BUSINESS_ACCOUNT_ID` | Opcional | WABA de Meta |
| WhatsApp | `WHATSAPP_ACCESS_TOKEN` | Opcional + secreta | Token de larga duración de System User |
| WhatsApp | `WHATSAPP_VERIFY_TOKEN` | Opcional + secreta | Debe coincidir con el verify token del panel de Meta |
| WhatsApp | `WHATSAPP_API_VERSION` | Opcional | `v23.0`; revisar changelog antes de subirla |
| Instagram | `INSTAGRAM_APP_ID` | Opcional | App Dashboard → Settings → Basic |
| Instagram | `INSTAGRAM_APP_SECRET` | Opcional + secreta | App Dashboard → Settings → Basic; firma los POST |
| Instagram | `INSTAGRAM_ACCESS_TOKEN` | Opcional + secreta | Token de larga duración |
| Instagram | `INSTAGRAM_VERIFY_TOKEN` | Opcional + secreta | Debe coincidir con el verify token del panel de Meta |
| Instagram | `INSTAGRAM_API_VERSION` | Opcional | `v23.0` |
| Email (fase 2) | `EMAIL_IMAP_HOST`, `EMAIL_IMAP_PORT`, `EMAIL_IMAP_USER`, `EMAIL_IMAP_PASS`, `EMAIL_SMTP_HOST`, `EMAIL_SMTP_PORT`, `EMAIL_SMTP_USER`, `EMAIL_SMTP_PASS`, `EMAIL_FROM` | Opcional; `*_PASS` secretas | Canal en fase 2. IMAP IDLE no funciona en serverless; no dejar credenciales falsas si el canal está apagado |
| Adjuntos | `S3_ENDPOINT` | Opcional; obligatoria si hay adjuntos | En Vercel: R2/S3/Supabase Storage. El default `http://localhost:9000` (MinIO) no sirve |
| Adjuntos | `S3_REGION` | Opcional | `us-east-1` por defecto |
| Adjuntos | `S3_BUCKET` | Opcional | Bucket creado en el proveedor |
| Adjuntos | `S3_ACCESS_KEY` | Opcional + secreta | Credencial del proveedor de almacenamiento |
| Adjuntos | `S3_SECRET_KEY` | Opcional + secreta | Credencial del proveedor de almacenamiento |
| Adjuntos | `S3_FORCE_PATH_STYLE` | Opcional | `true` es habitual con R2 |
| Webhooks salientes | `OUTBOUND_WEBHOOK_URL` | Opcional | Vacío desactiva los webhooks a n8n |
| Webhooks salientes | `OUTBOUND_WEBHOOK_SECRET` | Opcional + secreta | HMAC para firmar el webhook saliente |
| Arranque | `SEED_OWNER_PASSWORD` | Opcional + secreta | Cambiar `nexo123` antes de exponer la app; se usa en `/api/auth/bootstrap` |
| Modo | `NODE_ENV` | No definir | Vercel lo fija a `production` |
| Modo | `LOG_LEVEL` | Opcional | `info` por defecto |

- [ ] Ningún valor de `.env.example` con `PEGA_AQUÍ`, `cambia-esto` o `dev-` queda en Production.
- [ ] Rotados `JWT_SECRET`, `INGEST_TOKEN`, `CRON_SECRET` y la contraseña del owner.
- [ ] `OPENROUTER_API_KEY` configurada si la IA sigue activa; `AI_MONTHLY_BUDGET_USD` revisado.

---

## 3. Enlazar el repositorio y bajar las variables

```bash
vercel link
vercel env pull .env.local
```

- [ ] `vercel link` ejecutado en la raíz del repo, asociando el proyecto correcto de Vercel.
- [ ] `vercel env pull .env.local` ejecutado para comprobar las variables en local.
- [ ] `.env.local` no añadido a Git; sigue cubierto por `.gitignore`.
- [ ] Si falta alguna variable, añadirla con `vercel env add NOMBRE` y volver a hacer `vercel env pull .env.local`.

---

## 4. Aplicar migraciones con `DIRECT_URL`

`drizzle.config.ts` ya prioriza `DIRECT_URL` sobre `DATABASE_URL`, así que la cadena directa se usa sin editar el archivo. En PowerShell, fijarla en el entorno del shell antes de ejecutar:

```powershell
$env:DIRECT_URL = "<CADENA_DIRECTA>"
```

- [ ] `DIRECT_URL` apunta a la conexión directa, no al pooler.
- [ ] Migraciones aplicadas **antes** de activar tráfico. En el estado actual del repo, la vía compatible es:

```bash
npm run db:push
```

- [ ] Alternativa si se quiere historial de migraciones versionadas: `npm run db:generate` y después `npx drizzle-kit migrate`. Requiere que exista el SQL generado en `drizzle/`.
- [ ] Confirmado que no se ejecuta ninguna migración con la cadena `-pooler` (el modo transacción puede fallar).

> `CRON_SECRET` se captura al construir el deployment: si se cambia en este punto, debe generarse un deployment nuevo después.

---

## 5. Desplegar

```bash
vercel --prod
```

- [ ] `vercel --prod` ejecutado desde la raíz del repo. (`README.md` usa el equivalente `vercel deploy --prod`.)
- [ ] Revisado que el build usa `npm run build` de `package.json` y termina sin errores.
- [ ] `vercel.json` mantiene `framework: nextjs`, `regions: ["iad1"]`, `maxDuration: 60` para `/api/cron/tick` y el cron `0 0 * * *`.
- [ ] Región de la base de datos y región de la función alineadas.

---

## 6. Verificar `/api/health`

```bash
curl https://<dominio>/api/health
```

- [ ] Respuesta HTTP `200` con cuerpo `{"data":{"status":"ok","service":"nexo","time":"..."}}`.
- [ ] La respuesta no viene de caché: la ruta declara `export const dynamic = "force-dynamic"`.
- [ ] Entendido que este endpoint confirma que la función responde; **no comprueba la conexión a la base de datos**. Para eso, la prueba real es el primer mensaje y el primer tick.

Comprobación adicional del cron:

```bash
curl -H "Authorization: Bearer $CRON_SECRET" https://<dominio>/api/cron/tick
```

- [ ] Respuesta `200`.
- [ ] Una segunda llamada produce el mismo efecto, sin duplicados (idempotencia).
- [ ] Sin cabecera `Authorization`, la ruta devuelve `401`.

---

## 7. Configurar los webhooks con el dominio final

- [ ] **Telegram**: configurar el webhook con `https://<dominio>/api/webhooks/telegram`, `secret_token` igual a `TELEGRAM_WEBHOOK_SECRET` y `allowed_updates` con `message` y `callback_query`. Usar el dominio final, nunca una URL de preview.
- [ ] **WhatsApp Cloud**: en App Dashboard → WhatsApp → Configuration, Callback URL `https://<dominio>/api/webhooks/whatsapp` y verify token igual a `WHATSAPP_VERIFY_TOKEN`. Confirmar que la verificación GET devuelve el `hub.challenge` exacto.
- [ ] **Instagram**: en App Dashboard → Webhooks, suscribir el objeto `instagram` y el campo `messages`, con Callback URL `https://<dominio>/api/webhooks/instagram` y verify token igual a `INSTAGRAM_VERIFY_TOKEN`.
- [ ] **Meta**: confirmar que los POST llegan con `X-Hub-Signature-256` y que la firma se valida con el App Secret.
- [ ] Comprobado que cada token de verificación coincide exactamente con su variable en Production.

---

## 8. Comprobaciones posteriores al despliegue

- [ ] Enviar un mensaje de prueba por cada canal activo; aparece **una sola vez** en el inbox (dedupe por `externalId`).
- [ ] Generar una propuesta de IA con citas del centro de ayuda y aprobarla; verificar el estado `sent` con `provider_message_id`.
- [ ] Comprobar el flujo de aprobación desde Telegram (botón) y desde el dashboard.
- [ ] Abrir el inbox en escritorio y móvil; cortar y restaurar la red y confirmar que el polling recupera el estado aunque la SSE se haya cortado.
- [ ] Revisar Runtime Logs y Schedules → Cron Jobs → View Logs tras el primer disparo del cron.
- [ ] Confirmar que no hay secretos en los logs ni respuestas que devuelvan los valores cifrados de los canales.
- [ ] Cambiar la contraseña del owner si se ejecutó `/api/auth/bootstrap`.

---

## 9. Si el cron diario no basta

El cron de `vercel.json` es `0 0 * * *` para compatibilidad con Hobby. La documentación indica que en Hobby los cron son diarios (precisión por hora) y que expresiones como `* * * * *` fallan en el despliegue. Si el negocio necesita drenar la cola cada minuto:

1. **Opción recomendada**: pasar a Pro y cambiar en `vercel.json` el `schedule` a `*/1 * * * *`, revisando `maxDuration` del cron. Después, generar un deployment nuevo.
2. **Sin cambiar de plan**: usar un cron externo que llame por HTTP a `https://<dominio>/api/cron/tick` con la cabecera `Authorization: Bearer <CRON_SECRET>`. El endpoint ya valida exactamente esa cabecera.
3. **Si se necesita un proceso permanente** (por ejemplo IMAP IDLE real), evaluar un worker propio fuera de serverless.

En los tres casos, `/api/cron/tick` debe seguir siendo idempotente, reconciliar desde la última ejecución correcta y protegerse con un lock contra ejecuciones solapadas. Vercel no reintenta los crons fallidos.

---

## 10. Estado y documentación relacionada

- Estado del repo al preparar este checklist: build, typecheck y 15 pruebas pasan; no se ha realizado ningún despliegue.
- Contexto para alumnos: `docs/clase-vercel.md`.
- Detalles de configuración y límites: `docs/despliegue-vercel.md` y `docs/investigacion.md`.
- Canales y tokens: `docs/canales.md`.
- Operación diaria: `docs/runbook.md`.
