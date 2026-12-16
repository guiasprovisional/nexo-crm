# Despliegue de Nexo CRM (Supabase + GitHub + Vercel)

Procedimiento exacto, en este orden. **Este documento no ejecuta nada**: las
migraciones, los commits, los pushes y los despliegues los haces tú.
La URL real de la app **se obtiene al desplegar**; aquí se usa el marcador
`$NEXO_URL_REAL` y no se inventa ningún dominio.

Referencia: `vercel.json` (cron y `maxDuration`), `docs/migrations/0001_crm_enhancements.sql`,
`docs/rls-policies.sql`, `.env.example` y `API_DOCUMENTATION.md`.

---

## 1. Supabase (base de datos)

1. Entra a `https://supabase.com/dashboard` y crea un proyecto. Guarda la
   contraseña de la BD en un gestor seguro; el panel no la vuelve a mostrar.
   Elige una región cercana a la función de Vercel (`vercel.json` usa `iad1`).
2. En **Connect**, copia las dos cadenas y sustituye la contraseña (codificada
   por porcentaje si tiene caracteres reservados):
   - **Direct connection** → `DIRECT_URL` (host `db.<ref>.supabase.co`, puerto 5432).
     La usan `drizzle-kit`, `pg_dump` y `pg_restore`.
   - **Transaction pooler** → `DATABASE_URL` (puerto 6543, usuario `postgres.<ref>`).
     La usa la app en runtime. **No ejecutes migraciones con esta cadena.**
3. Abre **SQL Editor → New query** y ejecuta el contenido de
   `docs/migrations/0001_crm_enhancements.sql`. Crea `vector` (necesario para
   `kbDocument.embedding`), la columna `automationMode` y la tabla
   `opportunity`. Es idempotente y funciona también en una base vacía.
4. Crea el esquema completo con la cadena directa. `drizzle.config.ts` ya lee
   `DIRECT_URL`, pero `dotenv/config` carga `.env` (no `.env.local`), así que en
   PowerShell, desde la raíz del repo:

   ```powershell
   Copy-Item .env.local .env
   npm run db:push
   ```

   Alternativa sin copiar secretos a `.env`:

   ```powershell
   $env:DIRECT_URL = (Get-Content .env.local | Where-Object { $_ -match '^DIRECT_URL=' } | ForEach-Object { $_.Substring($_.IndexOf('=') + 1) })
   npm run db:push
   Remove-Item Env:\DIRECT_URL
   ```

   `db:push` crea todas las tablas de `src/db/schema.ts`, incluida `opportunity`
   y `automationMode` si el paso 3 no las creó.
5. Vuelve a ejecutar `docs/migrations/0001_crm_enhancements.sql` (opcional pero
   recomendado: así cubres cualquier base creada en el paso 4).
6. En **SQL Editor** ejecuta `docs/rls-policies.sql`: activa RLS en todas las
   tablas **sin ninguna política** y revoca todo privilegio a
   `anon`/`authenticated` (deny-all). Si ejecutaste una versión anterior, que
   permitía leer todas las tablas con la llave pública, vuelve a ejecutarlo y
   rota las contraseñas y los tokens como indica la cabecera del archivo.
   La autorización real está en la API con JWT; RLS es defensa en profundidad.
   El servidor entra con `DATABASE_URL` (rol propietario/service-role) y no usa
   Supabase Auth en el navegador.
7. **Storage** (si usas adjuntos): crea el bucket privado `nexo` y genera S3
   access keys en **Storage → S3**. Copia endpoint, región y credenciales a
   `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`;
   `S3_FORCE_PATH_STYLE=true`.
8. Verificación local antes de seguir:

   ```bash
   node scripts/check-supabase.ts
   node scripts/check-supabase.ts --ping
   ```

   Deben quedar sin pendientes y con conexión correcta. En SQL Editor:
   `SELECT extname FROM pg_extension WHERE extname='vector';` y
   `SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname='public';`.

---

## 2. GitHub (repo privado ya existente)

1. El remoto ya configurado es `https://github.com/AsterNodeLab/nexo-crm.git`.
   Confírmalo con `git remote -v` y comprueba que el repo sigue **privado** en
   Settings.
2. Trabaja en `main` (`git branch --show-current`). Revisa `git status --short`
   y comprueba que `.env`, `.env.local` y `node_modules` no aparecen (están en
   `.gitignore`).
3. Verifica antes de commitear: `npm ci`, `npm run typecheck`, `npm test`,
   `npm run build`.
4. Cuando Kevin lo autorice, hace el commit y el push (este paso no se ejecuta
   automáticamente):

   ```bash
   git add README.md API_DOCUMENTATION.md DEPLOYMENT.md .env.example docs/migrations/0001_crm_enhancements.sql docs/rls-policies.sql
   git commit -m "Documenta API, despliegue y migraciones del CRM"
   git push origin main
   ```

---

## 3. Vercel

1. En `https://vercel.com`, **Add New → Project** e importa el repositorio
   `AsterNodeLab/nexo-crm`. Detecta Next.js automáticamente; no cambies el
   directorio raíz ni el comando de build (`npm run build`).
2. El archivo `vercel.json` del repo ya contiene:

   ```json
   {
     "$schema": "https://openapi.vercel.sh/vercel.json",
     "framework": "nextjs",
     "regions": ["iad1"],
     "functions": { "src/app/api/cron/tick/route.ts": { "maxDuration": 60 } },
     "crons": [{ "path": "/api/cron/tick", "schedule": "0 0 * * *" }]
   }
   ```

3. En **Project → Settings → Environment Variables**, añade **todas** las
   variables de `.env.example` para el entorno **Production** (y Preview si
   quieres probar antes). Obligatorias antes de exponer:

   | Variable | Valor |
   |---|---|
   | `DATABASE_URL` | Cadena del transaction pooler de Supabase. |
   | `DIRECT_URL` | Cadena directa de Supabase. |
   | `JWT_SECRET` | Cadena larga y aleatoria (nunca `dev-only-change-me`). |
   | `INGEST_TOKEN` | Secreto del header `x-ingest-token`. |
   | `CRON_SECRET` | Secreto del cron y del bootstrap. |
   | `SEED_OWNER_PASSWORD` | Contraseña del owner (nunca `nexo123`). Sin ella, o con la de ejemplo, las rutas protegidas responden 500 en producción y no se crea el owner contra una base remota. |
   | `APP_URL` | `https://<dominio-real-obtenido-al-desplegar>`. |

   Opcionales según lo que actives: `API_ACCESS_TOKEN` (API de solo lectura; ver
   `API_DOCUMENTATION.md`), `N8N_WEBHOOK_TOKEN` (protege `/api/automations/reply`
   y `/api/automations/conversations/[id]`),
   `OUTBOUND_WEBHOOK_URL` + `OUTBOUND_WEBHOOK_SECRET` (eventos HMAC hacia n8n),
   `OPENROUTER_API_KEY` (sin ella no hay IA), credenciales de Telegram/Meta y
   las de Storage. `NODE_ENV` lo fija Vercel; no lo definas a mano.
   Los cambios de secretos requieren **redeploy** para aplicarse.
4. Despliega con el botón **Deploy** o con `vercel --prod`. **Copia la URL real
   que muestra Vercel al terminar**; esa es `$NEXO_URL_REAL` para el resto de
   pasos. No existe una URL fija en este repo.
5. Inicializa los datos (una sola vez; es idempotente). En producción el
   bootstrap exige Bearer `CRON_SECRET`:

   ```bash
   curl -sS -X POST -H "Authorization: Bearer $CRON_SECRET" "$NEXO_URL_REAL/api/auth/bootstrap"
   # -> {"data":{"bootstrapped":true}}
   ```

   Crea el workspace `nexo`, el agente `owner@nexo.local` (contraseña
   `SEED_OWNER_PASSWORD`) y el canal web.
6. Verifica HTTPS y salud del servicio:

   ```bash
   curl -sS -i "$NEXO_URL_REAL/api/health"
   # HTTP/2 200 y {"data":{"status":"ok","service":"nexo","time":"..."}}
   curl -sS -X POST "$NEXO_URL_REAL/api/auth/login" \
     -H 'Content-Type: application/json' \
     -d '{"email":"owner@nexo.local","password":"TU_PASSWORD_DEL_OWNER"}'
   ```

   Comprueba en el navegador que la URL usa `https://` y que la cookie
   `nexo_token` aparece como `HttpOnly; Secure`.
7. Configura los webhooks con `$NEXO_URL_REAL` (sin rutas inventadas):
   - Telegram: `setWebhook` con `url = $NEXO_URL_REAL/api/webhooks/telegram` y
     `secret_token` igual al `verifyToken` del canal (o `TELEGRAM_WEBHOOK_SECRET`).
   - WhatsApp / Instagram: registra `$NEXO_URL_REAL/api/webhooks/whatsapp` y
     `/api/webhooks/instagram` con su `verify_token`; Meta hará un GET de
     verificación que debe devolver el challenge.
   - n8n: importa `n8n-crm-integration.json`, pon `OUTBOUND_WEBHOOK_URL` con la
     URL del webhook de n8n y usa `N8N_WEBHOOK_TOKEN` como Bearer en el nodo
     "Devolver propuesta al CRM". El CRM envía la firma
     `x-nexo-signature: sha256=<HMAC>`; ver el apartado 4 de `API_DOCUMENTATION.md`.
8. Comprueba el cron y los logs:
   - Vercel añade `Authorization: Bearer $CRON_SECRET` a los Cron Jobs cuando
     la variable existe. El endpoint `/api/cron/tick` la valida. Si usas un cron
     externo, envíala tú.
   - Revisa **Runtime Logs** y **Schedules → Cron Jobs → View Logs** tras la
     primera ejecución.
9. Prueba final: entra a `$NEXO_URL_REAL/inbox`, envía un mensaje de prueba por
   el widget o Telegram, verifica el dedupe y aprueba una propuesta; la salida
   debe quedar en estado `sent` tras el siguiente tick.

### Limitaciones reales de Hobby

- `vercel.json` programa el cron **una vez al día** (`0 0 * * *`). Es el
  máximo del plan Hobby: no se puede configurar cada minuto. En Pro cambia el
  schedule a `*/1 * * * *` y, si hace falta, sube `maxDuration`. Para envíos más
  rápidos en Hobby usa un cron externo que llame a `/api/cron/tick` con el Bearer.
- El cron es *best effort*: puede duplicarse. El código ya es idempotente
  (leases atómicos, dedupe y marcas de auditoría).
- SSE por instancia: la UI usa polling como fallback.
- Sin IMAP IDLE persistente: el correo sigue en fase 2.
- `src/lib/db.ts` crea el pool con `max: 10` en producción y no fija
  `prepare: false`. Si el pooler de Supabase rechaza prepared statements, hay
  que ajustar esa configuración en el cliente (fuera del alcance de este repo
  de documentación).

---

## 4. Estado de este documento

No se ha ejecutado ningún despliegue, push ni migración remota desde aquí.
Antes de tocar producción, confirma la URL real, los secretos y el estado del
repo en GitHub.
