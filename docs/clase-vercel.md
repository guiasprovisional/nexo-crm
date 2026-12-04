# Vercel para Nexo: clase de despliegue

Material didáctico para la clase. Sirve para entender el modelo de ejecución de Vercel y leer con criterio el `vercel.json` de Nexo. No contiene despliegues reales: el procedimiento operativo está en `docs/vercel-checklist.md`.

## Objetivo de la clase

Al terminar, poder explicar:

1. qué es Vercel y qué significa que una app corra en modo *serverless*;
2. qué es una función dentro de Nexo y por qué no es un proceso permanente;
3. para qué sirven los tres entornos de variables (development, preview y production);
4. qué es un preview deployment y por qué los webhooks apuntan al dominio final;
5. cómo funciona el cron de `vercel.json` y qué pasa si el plan Hobby se queda corto;
6. por qué no hay IMAP IDLE persistente ni SSE infinita, y por qué la UI usa polling;
7. la diferencia entre "listo para desplegar" y "desplegado".

---

## 1. Una analogía para toda la clase

Imagina un edificio de oficinas donde las recepcionistas **no están sentadas todo el día**. Cuando suena el teléfono, una recepcionista aparece, atiende la llamada, anota el resultado en un archivo y se va. Si suenan veinte teléfonos a la vez, aparecen veinte recepcionistas. Si no suena ninguno, no hay nadie en el edificio.

| Elemento de la analogía | En Vercel |
|---|---|
| El arrendador del edificio | Vercel: construye la app, pone el dominio y gestiona la infraestructura |
| La recepcionista que aparece al llamar | Una función (*serverless function*): se crea por petición y desaparece al terminar |
| La caja fuerte con credenciales de cada turno | Las variables de entorno, separadas por development / preview / production |
| La sala de ensayo con una copia del local | Un preview deployment: mismo código, URL propia y variables propias |
| El nombre en la puerta | El dominio de producción, el que ven los usuarios y los webhooks |
| La alarma que revisa el correo una vez al día | El cron job de `vercel.json` |
| Las cámaras de seguridad | Runtime Logs y los logs del cron |
| La jornada máxima de la recepcionista | `maxDuration`: cuánto puede vivir una función |

La idea central es una sola: **no hay una oficina abierta de forma continua**. Hay funciones que aparecen, trabajan y se van. Muchas decisiones de diseño de Nexo se explican con esto.

---

## 2. Qué es Vercel y qué es el modelo serverless

Vercel es una plataforma que toma un repositorio, construye la aplicación y la sirve por HTTPS. En un proyecto Next.js como Nexo, cada petición HTTP se convierte en una ejecución de código en la nube.

En un servidor tradicional hay una máquina encendida las 24 horas con un proceso esperando peticiones. En el modelo *serverless* (sin servidor que gestionar, no es que no haya servidores) ocurre esto:

- La plataforma **crea una instancia** cuando llega una petición.
- La instancia **ejecuta una función** y devuelve una respuesta.
- Después se **congela y se reutiliza**, o se apaga (*scale to zero*).
- No hay disco local persistente entre ejecuciones.
- El tiempo de vida está limitado: en Hobby, una función dura como máximo 300 segundos por defecto.

**Ejemplo concreto en Nexo.** Telegram envía un POST a `/api/webhooks/telegram`. Se crea una instancia, valida la cabecera `X-Telegram-Bot-Api-Secret-Token`, normaliza el mensaje, lo guarda en PostgreSQL y responde. La instancia no se queda escuchando Telegram: Telegram volverá a llamar cuando haya otro mensaje.

**Consecuencias directas en la arquitectura de Nexo:**

- Los adjuntos no se escriben en disco: van a S3, R2 o Supabase Storage y viajan como URL.
- La base de datos se conecta mediante un pooler (cadena `-pooler` o puerto `6543`), con una sola conexión por instancia y sin *prepared statements* en modo transacción.
- Los temporizadores no viven dentro de la app: los dispara un cron desde fuera.

---

## 3. Qué es una función, vista en código

En Next.js App Router, una función HTTP es un *route handler*: un archivo `route.ts` dentro de `src/app/api/`. Expone métodos HTTP y usa los objetos `Request` y `Response` de la web.

La función más sencilla de Nexo es `/api/health`:

```ts
export const dynamic = "force-dynamic";

export async function GET() {
  return ok({
    status: "ok",
    service: "nexo",
    time: new Date().toISOString(),
  });
}
```

Lee este código en voz alta en clase:

- `GET` indica qué método atiende. Un `POST` a esa misma URL daría `405`.
- `ok(...)` devuelve un JSON con forma `{ "data": { ... } }` y estado `200`.
- `export const dynamic = "force-dynamic"` evita que la respuesta se sirva desde caché. En un endpoint de diagnóstico es importante: si está cacheado, los logs no muestran la ejecución real.

Otro ejemplo, `/api/cron/tick`, muestra una función con autenticación:

```ts
export async function GET(req: Request) {
  const auth = req.headers.get("authorization");
  if (auth !== `Bearer ${env.CRON_SECRET}`) return bad("UNAUTHORIZED", "Cron no autorizado.", 401);
  return ok(await runTick());
}
```

Y en `vercel.json` esa misma función tiene un límite propio:

```json
"functions": {
  "src/app/api/cron/tick/route.ts": {
    "maxDuration": 60
  }
}
```

Es decir: una función es un endpoint con un método, una respuesta y un límite de tiempo. No es un demonio ni un hilo que sigue corriendo cuando termina la petición.

---

## 4. Variables de entorno por entorno

Las variables de entorno son la caja fuerte de la analogía. El código no las escribe: las lee de `process.env`. Nexo las centraliza en `src/lib/env.ts`, que las valida con Zod y aplica valores por defecto.

Hay tres entornos:

| Entorno | Dónde vive | Para qué se usa |
|---|---|---|
| **Development** | `.env.local` en la máquina local, con `npm run dev` | Desarrollar con Docker/MinIO y datos de ejemplo |
| **Preview** | Configuración de Vercel aplicada a los deployments de commits y Pull Requests | Probar una rama con URL propia sin tocar producción |
| **Production** | Configuración de Vercel aplicada al deployment del dominio final | Atender a los usuarios reales |

Comandos que aparecen en el repo (ver `README.md`):

```bash
npm i -g vercel
vercel link
vercel env pull .env.local
vercel --prod
```

Con `vercel env add NOMBRE` se añade cada variable en el panel de Vercel. Con `vercel env pull .env.local` se bajan los valores a la máquina local para trabajar; ese archivo no se sube a Git.

Tres reglas que conviene repetir en clase:

1. **Los valores de `.env.example` son plantillas.** `PEGA_AQUÍ...`, `cambia-esto...` y los defaults de `src/lib/env.ts` (`dev-only-change-me`, `dev-cron-secret`, `nexo123`) son solo para desarrollo. En producción se generan secretos aleatorios reales para `JWT_SECRET`, `INGEST_TOKEN`, `CRON_SECRET` y `SEED_OWNER_PASSWORD`.
2. **El entorno cambia el significado de una URL.** `APP_URL=http://localhost:3000` es correcto en local; en producción debe ser `https://<dominio-final>`.
3. **Un secreto del cron se captura al construir el deployment.** Si se rota `CRON_SECRET` en Vercel, hay que generar un deployment nuevo para que el cron use el valor nuevo.

`NODE_ENV` no se define a mano en Producción: Vercel lo fija como `production`.

---

## 5. Preview deployments y dominios

Cada commit o Pull Request puede generar un **preview deployment**: una URL única con el mismo código, pero que apunta a sus propias variables. Es la sala de ensayo. Permite probar un cambio de IA, de widget o de webhook sin afectar a los usuarios reales.

El **dominio de producción** es el alias estable que Vercel asocia al deployment aprobado. Es la única dirección que debe aparecer en la documentación para alumnos y clientes.

Aquí está el error más frecuente que conviene explicar:

> Configurar el webhook de Telegram con la URL de un preview deployment.

Telegram guarda **una sola URL** de webhook: la última que se configure gana. Si apuntas el bot a una URL de preview y luego borras ese deployment, los mensajes dejan de llegar. Lo correcto es usar siempre `https://<dominio-final>/api/webhooks/telegram`. Lo mismo aplica a Meta (WhatsApp e Instagram): su verificación GET y sus POST deben apuntar al dominio final.

En resumen: preview para probar, dominio final para recibir.

---

## 6. Cron jobs: la alarma del edificio

`vercel.json` define una alarma:

```json
"crons": [
  {
    "path": "/api/cron/tick",
    "schedule": "0 0 * * *"
  }
]
```

Cómo se lee esa expresión: "a las 00:00 UTC de cada día". Vercel hace una petición **GET** a esa ruta de producción, añade la cabecera `Authorization: Bearer <CRON_SECRET>` si la variable existe y marca la petición con `User-Agent: vercel-cron/1.0`.

| Plan | Intervalo mínimo | Precisión |
|---|---|---|
| Hobby | una vez al día | por hora (puede dispararse hasta 59 minutos tarde) |
| Pro | una vez por minuto | por minuto |

Cuatro detalles que separan la teoría de la operación real:

- **Entrega best effort.** Vercel no reintenta un cron fallido: puede no ejecutarse o duplicarse. Por eso `/api/cron/tick` debe ser idempotente y reconciliar el trabajo pendiente, con un lock que evite solapamientos.
- **Sin redirecciones.** Un cron no sigue 3xx, así que la ruta debe responder directamente y con `force-dynamic`.
- **Cron legacy.** La documentación de Vercel indica que Cron Jobs migrará a *Schedules*; después del despliegue conviene revisar esa sección del panel.
- **El tick es el drenaje de la cola.** `runTick()` expira propuestas y publica mensajes aprobados. No hay Redis obligatorio: la cola vive en PostgreSQL.

**Ejemplo para entender el límite.** `AI_PROPOSAL_TTL_MINUTES=30` significa que una propuesta caduca a los 30 minutos. Con un cron diario, esa expiración puede no ejecutarse hasta 24 horas después. La app sigue funcionando, pero el comportamiento no es el deseado.

**Si el cron diario no basta**, hay tres salidas, en este orden de preferencia:

1. Pasar a Pro y cambiar el `schedule` a `*/1 * * * *` para drenar cada minuto, y generar un deployment nuevo.
2. Mantener Hobby y usar un cron externo que llame por HTTP a `https://<dominio>/api/cron/tick` con `Authorization: Bearer <CRON_SECRET>`. El endpoint ya está preparado para eso.
3. Si se necesita un proceso siempre vivo (por ejemplo IMAP IDLE real), salir de serverless y usar un worker propio.

En cualquiera de los tres casos, la idempotencia del tick sigue siendo obligatoria.

---

## 7. Logs y límites reales

### Dónde mirar

- **Runtime Logs** del proyecto en Vercel: peticiones, errores y salida de consola de las funciones.
- **Schedules → Cron Jobs → View Logs**: ejecuciones de la alarma. Si el endpoint está cacheado o redirige, puede no aparecer nada; de ahí `force-dynamic`.

### Límites que afectan a Nexo

| Límite | Consecuencia | Decisión en Nexo |
|---|---|---|
| Duración máxima de una función (300 s en Hobby; 60 s configurados para el cron) | Una conexión abierta cuenta como tiempo de ejecución | El cron tiene `maxDuration: 60`; la SSE se cierra por tiempo y el cliente reconecta |
| Cuerpo de petición de 4,5 MB por defecto | Adjuntos grandes no pueden viajar en el JSON | Los archivos van a S3/R2 y se envía solo la URL |
| Sin sistema de archivos persistente | Lo que se escriba en disco desaparece | Nada de guardar adjuntos en local |
| Memoria: 2 GB en Hobby, 4 GB en Pro | Procesos grandes se cortan | Procesamiento ligero en el webhook; trabajo pesado a la cola |
| Pooler en modo transacción | No funcionan `LISTEN/NOTIFY`, `SET` de sesión ni prepared statements | `DATABASE_URL` pooled, `max: 1`, `prepare: false`; `DIRECT_URL` solo para migraciones |

### Dos limitaciones que parecen bugs y no lo son

**Sin IMAP IDLE persistente.** El protocolo IMAP define `IDLE` (RFC 2177) para mantener una conexión abierta y recibir correo nuevo al instante, pero exige renovarla al menos cada 29 minutos. Nexo corre en funciones que viven segundos y se apagan, así que no puede mantener ese socket. Las alternativas reales son Gmail API con Pub/Sub (renovar `watch` al menos cada 7 días) o polling acotado desde un cron. Por eso el canal de email está en fase 2.

**SSE por instancia.** `/api/stream` emite eventos (`message.created`, `conversation.updated`, `approval.created`, `approval.decided`) mediante Server-Sent Events. En Vercel, el contador de duración incluye el tiempo con la respuesta abierta. Una SSE infinita agotaría el límite de la función y además quedaría ligada a una sola instancia: un evento generado en otra instancia no llega por ese stream. El cliente debe reconectar usando un cursor o `Last-Event-ID`, y el servidor enviar *heartbeats*. Por eso la UI complementa el stream con **polling**: es un mecanismo de respaldo que reconstruye el estado aunque la conexión se haya cortado o el evento haya ocurrido en otra instancia.

---

## 8. "Listo para desplegar" no es "desplegado"

Son dos estados distintos y conviene no confundirlos en clase.

| Listo para desplegar | Desplegado |
|---|---|
| `npm run typecheck`, `npm test` y `npm run build` pasan | El código está en el dominio de producción y sirve tráfico real |
| `vercel.json` tiene la región, la función y el cron correctos | `/api/health` responde 200 en el dominio final |
| Las variables están definidas para Production y Preview | El cron se dispara y aparece en View Logs |
| Los secretos de ejemplo ya se sustituyeron | Un mensaje de prueba recorre el webhook y aparece una sola vez en el inbox |
| Las migraciones se aplicaron con `DIRECT_URL` | Una aprobación llega a `sent` con `provider_message_id` |
| Los webhooks apuntan al dominio final | Los logs se revisaron después de la primera hora de tráfico |

Estado real del repo al preparar esta clase: build, typecheck y 15 pruebas pasan; `vercel.json` está preparado para Hobby. En este material **no se ha ejecutado ningún despliegue**. Pasar de la columna izquierda a la derecha es lo que ordena `docs/vercel-checklist.md`.

---

## 9. Ejercicio final

**Caso.** Un grupo quiere probar Nexo con alumnos. Usarán un bot de Telegram, un buzón de Gmail, propuestas de IA con `AI_PROPOSAL_TTL_MINUTES=30` y el plan Hobby de Vercel. Deben entregar el plan antes de apuntar el bot a la URL pública.

### Tareas

1. Decide si la prueba se hace en un preview deployment o en producción, y justifica por qué.
2. Clasifica estas variables como obligatoria, opcional o secreta: `DATABASE_URL`, `DIRECT_URL`, `JWT_SECRET`, `CRON_SECRET`, `TELEGRAM_WEBHOOK_SECRET`, `OPENROUTER_API_KEY`, `S3_ENDPOINT`, `LOG_LEVEL`.
3. Explica en dos frases por qué la UI usa polling aunque exista `/api/stream`.
4. Explica por qué no se puede mantener IMAP IDLE en Vercel y qué alternativa corresponde a Gmail.
5. Con TTL de 30 minutos y cron diario, propón una solución y describe qué debe garantizar `/api/cron/tick` para que sea segura.
6. Escribe el orden correcto de estas acciones: configurar webhooks, `vercel link`, crear la base de datos, verificar `/api/health`, aplicar migraciones con `DIRECT_URL`, `vercel --prod`.
7. Indica qué respuesta HTTP y qué cuerpo se esperan de `curl https://<dominio>/api/health`.

### Respuesta guía

1. En preview: permite probar cambios sin afectar a producción. Eso sí, el bot de Telegram se apunta al dominio final; para aislar la prueba se usa un bot distinto o se espera al dominio definitivo.
2. `DATABASE_URL` y `DIRECT_URL`: obligatorias y secretas (pooled la primera, directa la segunda). `JWT_SECRET` y `CRON_SECRET`: obligatorias y secretas. `TELEGRAM_WEBHOOK_SECRET`: secreta, obligatoria si Telegram está activo. `OPENROUTER_API_KEY`: secreta, opcional si la IA está desactivada. `S3_ENDPOINT`: opcional, necesaria si hay adjuntos; no es secreta. `LOG_LEVEL`: opcional.
3. La SSE se corta por el límite de duración de la función y pertenece a una instancia; el polling reconstruye el estado aunque el evento ocurriera en otra instancia o la conexión se cerrara.
4. IMAP IDLE exige una conexión viva y renovarla cada menos de 29 minutos; una función serverless no la mantiene. Para Gmail, la alternativa documentada es Gmail API con Pub/Sub y renovación de `watch`.
5. Subir a Pro con `*/1 * * * *`, o usar un cron externo que llame al mismo endpoint con `Bearer <CRON_SECRET>`. El tick debe ser idempotente, reconciliar desde la última ejecución correcta y evitar solapamientos con un lock.
6. Crear la base de datos → `vercel link` → aplicar migraciones con `DIRECT_URL` → `vercel --prod` → verificar `/api/health` → configurar webhooks → comprobaciones posteriores.
7. HTTP 200 con un cuerpo `{"data":{"status":"ok","service":"nexo","time":"..."}}`. Ese endpoint confirma que la función responde; no comprueba la base de datos.

---

Siguiente documento: `docs/vercel-checklist.md`, con el procedimiento ordenado para ejecutar todo lo anterior.
