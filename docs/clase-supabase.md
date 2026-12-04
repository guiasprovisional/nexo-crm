# Supabase en la clase de Nexo

Material de clase. Spanish neutro, de lo simple a lo complejo. No contiene credenciales reales.

---

## 1. La idea en una frase

Supabase es **PostgreSQL gestionado con varios servicios alrededor**: la base de datos deja de ser un contenedor que arrancas tú y pasa a ser un servicio que alguien mantiene, con panel web para ver tablas, archivos y copias de seguridad.

**Analogía cotidiana.** Imagina que antes cocinabas en tu casa: comprabas los alimentos, lavabas los platos y arreglabas la nevera (eso es `docker compose up` con Postgres y MinIO). Supabase es un **edificio de servicios amueblado**:

- la **bodega con estantes** es Postgres: ahí guardas los datos;
- el **cuarto de archivos** es Storage: ahí guardas los adjuntos;
- la **recepción** es Auth: decide quién entra;
- el **interfono** es Realtime: avisa de cambios en vivo;
- la **cocina rápida** son las Edge Functions: código que se ejecuta cerca del visitante.

Nexo solo alquila **la bodega y el cuarto de archivos**. La recepción ya es propia (tabla `agent` y JWT con `JWT_SECRET`), el interfono ya es SSE propio (`/api/stream`) y la cocina rápida ya es Vercel. Alquilar los cinco servicios sería pagar y mantener piezas que el proyecto no usa.

---

## 2. Qué incluye Supabase y qué usa Nexo

| Servicio | Qué es, en palabras sencillas | ¿Lo usa Nexo? | Motivo |
|---|---|---|---|
| **Postgres gestionado** | Base de datos relacional; soporta la extensión `vector` para búsqueda semántica | **Sí** | Todo el esquema de `src/db/schema.ts` vive aquí, incluido `kbDocument.embedding` de 1536 dimensiones |
| **Storage** | Archivos en buckets, con API compatible con S3 | **Sí** | Los adjuntos de mensajes se suben al bucket `nexo` con `src/lib/storage.ts` |
| **Auth** | Registro, login, sesiones y JWT del proveedor | No | Nexo ya tiene su propia identidad de agentes y su JWT; mezclar dos sistemas de login duplicaría usuarios y secretos |
| **Realtime** | Suscripciones websocket a cambios en tablas | No | El inbox usa Server-Sent Events en `/api/stream`, con polling como respaldo |
| **Edge Functions** | Funciones en TypeScript/Deno que corren en el edge | No | La app ya corre en Vercel con Node 24; añadir otro runtime complicaría el despliegue |

Conclusión para la clase: **elegir menos servicios es una decisión de arquitectura, no una limitación**. La base del CRM sigue siendo la misma; solo cambia dónde se ejecuta Postgres.

---

## 3. Cómo se ve un proyecto desde la consola

Entrando a `https://supabase.com/dashboard` y abriendo un proyecto, lo que verán los alumnos es:

1. **Nombre y reference del proyecto.** Un identificador corto tipo `abcdefghijklmnop` (el *project ref*). Aparece en los hostnames de la base de datos y de Storage. No es secreto, pero conviene no compartirlo en público.
2. **Botón `Connect` (arriba a la derecha).** Abre el diálogo con las cadenas de conexión. Ahí están las dos que importan: *Direct connection* y *Transaction pooler*. El panel muestra el host, el puerto y el usuario de cada modo; hay que copiarlos, nunca inventarlos.
3. **Table Editor.** Vista de las tablas como una hoja de cálculo. Es útil para mirar una fila de `conversation` o `contact`, pero **no sustituye a las migraciones**: los cambios de esquema se hacen con Drizzle.
4. **SQL Editor.** Donde se ejecuta `CREATE EXTENSION IF NOT EXISTS vector;` antes de migrar. Es el equivalente a escribir SQL directamente en la bodega.
5. **Database → Extensions.** Listing de extensiones activas; confirma que `vector` aparece como instalada.
6. **Storage → Buckets.** Aquí se crea el bucket `nexo`. Si el bucket es privado, los archivos se sirven con URLs firmadas generadas en el servidor.
7. **Storage → S3.** Muestra el *endpoint*, la *región* y permite generar un par de *S3 access keys*. Esos cuatro datos son los que se mapean a las variables `S3_*` de Nexo. La página también avisa de que las llaves son **solo para servidor** y saltan RLS.
8. **Settings → API.** Muestra la URL del proyecto y llaves `anon`/`publishable`/`service_role`. Nexo **no las usa**: las llaves de cliente quedarían expuestas al navegador. Este panel se visita para saber que existen, no para copiarlas al `.env.local`.
9. **Logs y Backups.** Logs de la base de datos y copias automáticas (según plan). Sirven para diagnosticar un fallo de conexión y para restaurar.

La consola, por tanto, es el *panel de control del edificio*: decide qué servicios existen y qué credenciales se entregan, pero el código de Nexo sigue hablando directamente con Postgres y con el endpoint S3.

---

## 4. Las dos cadenas de conexión

Sigue la analogía: la **cadena directa** es tener la llave de la bodega; vas tú, abres y cierras, y la bodega recuerda cómo dejaste las cosas. El **pooler de transacciones** es un conserje: te presta una llave solo mientras haces una gestión rápida y luego la devuelve a un montón de llaves compartidas. El conserje es muy eficiente con muchas visitas cortas, pero **no recuerda tu configuración de sesión** entre visitas.

### Cadena directa (`DIRECT_URL`)

```text
postgresql://postgres:[PASSWORD]@db.[REF].supabase.co:5432/postgres
```

- Usuario `postgres`, host `db.<ref>.supabase.co`, puerto **5432**.
- Una sesión completa: admite `prepared statements`, locks de sesión, `LISTEN/NOTIFY` y comandos nativos como `pg_dump`.
- Se usa para **migraciones, extensiones, backups y restauración**. Es una operación única, de larga duración y controlada por una persona.

### Pooler de transacciones (`DATABASE_URL`)

```text
postgresql://postgres.[REF]:[PASSWORD]@aws-0-[REGION].pooler.supabase.com:6543/postgres
```

- Usuario `postgres.<ref>`, host del pooler y puerto **6543** (el host exacto se copia del panel; no se deduce de la región).
- Devuelve la conexión al pool al terminar cada transacción. Por eso **no admite prepared statements** (`prepare: false` en Postgres.js) y pierde el estado de sesión entre transacciones.
- Se usa en **runtime**, especialmente en serverless (Vercel), donde muchas instancias cortas abren y cierran conexiones. El pooler es la puerta IPv4; la conexión directa de Supabase es IPv6 salvo que se contrate el complemento IPv4.

### Regla que Nexo aplica

| Operación | Variable | Cadena |
|---|---|---|
| Migraciones y `pg_dump` | `DIRECT_URL` | Directa |
| App en producción (Vercel) | `DATABASE_URL` | Pooler de transacciones |

En el código se ve así:

- `drizzle.config.ts:9-11` lee `DIRECT_URL` para `drizzle-kit`.
- `src/lib/db.ts:20` crea el cliente con `DATABASE_URL` para la aplicación.

Si se invierten las cadenas, `db:push` puede fallar en modo transacción, o la app puede agotar el límite de conexiones. **Migraciones → `DIRECT_URL`; app → `DATABASE_URL`.**

> Detalle a corregir antes de producción, documentado en `docs/despliegue-vercel.md`: el cliente de `src/lib/db.ts` todavía usa `max: 10/5` y no fija `prepare: false` ni `ssl: "require"`. Con el pooler transaction conviene `max: 1`, `prepare: false` y SSL obligatorio. No se ha cambiado en esta clase para no tocar código de producción sin prueba previa.

---

## 5. Recorrido guiado de la clase

1. Crear un proyecto de prueba en Supabase y anotar el *project ref* y la región.
2. En `Connect`, copiar la cadena directa y la del pooler. Sustituir `[PASSWORD]` por la contraseña del proyecto (codificando caracteres especiales).
3. En el SQL Editor, ejecutar `CREATE EXTENSION IF NOT EXISTS vector;`. El esquema de Nexo tiene una columna vectorial y fallará si la extensión no existe.
4. Rellenar `.env.local` y ejecutar `npm run db:push` con la cadena directa.
5. Crear el bucket `nexo` y generar las S3 access keys; mapearlas a `S3_*`.
6. Ejecutar `node scripts/check-supabase.ts` y comprobar que todo aparece como *configurado*.

El paso a paso exacto, con comandos y tabla de variables, está en `docs/supabase-setup.md`.

---

## 6. Ejercicio final

**Objetivo:** dejar un proyecto de Supabase de prueba conectado a Nexo sin publicar ningún secreto.

1. Crea el proyecto y copia las dos cadenas a `.env.local` (`DATABASE_URL` = pooler, `DIRECT_URL` = directa).
2. Activa `vector` desde el SQL Editor.
3. Ejecuta `npm run db:push`. Anota el resultado.
4. Crea el bucket `nexo`, genera las S3 access keys y completa las variables `S3_*` con `S3_FORCE_PATH_STYLE=true`.
5. Ejecuta `node scripts/check-supabase.ts` y después `node scripts/check-supabase.ts --ping`.
6. Abre el Table Editor y confirma que aparecen tablas como `workspace`, `contact` y `conversation`.

**Entrega:** un párrafo con tres respuestas:

- ¿Por qué `db:push` usa `DIRECT_URL` y no `DATABASE_URL`?
- ¿Qué diferencia hay entre `postgres.<ref>@...:6543` y `postgres@db.<ref>...:5432`?
- ¿Qué servicio de Supabase se usa para los adjuntos y por qué las llaves S3 no pueden ir al navegador?

**Resultado esperado del checklist** (sin valores, solo estados):

```text
[configurado] DATABASE_URL          Pooler de transacciones (app)
[configurado] DIRECT_URL            Conexión directa (migraciones)
[configurado] S3_ENDPOINT           Endpoint S3 de Storage
...
Resumen: 8 configurados, 0 pendientes.
Ping: conexión correcta.
```

Si una línea dice `pendiente`, el propio script imprime una pista debajo del resumen. No hace falta pegar aquí ninguna cadena de conexión: pegar el estado ya basta para corregirlo.
