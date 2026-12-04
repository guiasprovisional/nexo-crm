# Conectar Nexo a Supabase (paso a paso)

Procedimiento para el proyecto de clase. No despliega nada y no ejecuta migraciones automáticamente: el alumno decide cuándo lanzarlas. Ningún valor secreto se escribe en este documento ni se imprime en pantalla.

**Reglas de oro**

- `.env` y `.env.local` ya están en `.gitignore`. Nunca los subas y nunca pegues su contenido en un chat.
- Si una credencial se filtra por error, rótala en el panel de Supabase y vuelve a pegarla; no la reutilices.
- `DIRECT_URL` es para migraciones y backups. `DATABASE_URL` es para la app en ejecución.

---

## 1. Crear el proyecto

1. Entra a `https://supabase.com/dashboard` y pulsa **New project**.
2. Elige nombre, contraseña de base de datos y región. Para la clase, selecciona la región más cercana a donde correrá la función (en Vercel `iad1` es Washington D.C.; una región `us-east-1` reduce latencia).
3. Guarda la contraseña de la base de datos en un gestor de contraseñas. El panel **no la muestra después**: si la pierdes, usa **Reset database password** (esto rompe las conexiones que la usan).
4. Anota el *project ref* que aparece en la URL del proyecto. No es un secreto, pero tampoco hace falta publicarlo.

En el plan gratuito la conexión directa es IPv6; el pooler compartido es IPv4 y funciona desde cualquier red. Si tu máquina no tiene IPv6, usa el pooler para las pruebas de conexión y pide el complemento IPv4 si necesitas la directa desde esa red.

---

## 2. Copiar las dos cadenas de conexión

En el proyecto: **Connect** (arriba) → elige el método → copia la cadena → sustituye `[YOUR-DATABASE-PASSWORD]` por la contraseña real.

Si la contraseña tiene caracteres reservados (`&`, `#`, `?`, `@` o espacio), **codifícalos por porcentaje** en la cadena; si no, la conexión fallará aunque la contraseña sea correcta.

| Cadena del panel | Método en el diálogo | Variable en Nexo | Uso |
|---|---|---|---|
| `postgresql://postgres:[PASSWORD]@db.[REF].supabase.co:5432/postgres` | Direct connection | `DIRECT_URL` | Migraciones, extensiones, `pg_dump`, restauración |
| `postgresql://postgres.[REF]:[PASSWORD]@aws-0-[REGION].pooler.supabase.com:6543/postgres` | Transaction pooler | `DATABASE_URL` | Aplicación en runtime (Vercel) |

Fíjate en dos detalles que la gente confunde:

- El usuario cambia: `postgres` en la directa, `postgres.<ref>` en el pooler compartido.
- El host del pooler **no se inventa** a partir de la región; se copia del diálogo *Connect*.

Pega ambas cadenas en `.env.local`. No las pegues en el chat ni en un issue.

---

## 3. Activar pgvector antes de migrar

El esquema de Nexo define `kbDocument.embedding` como `vector(1536)` (`src/db/schema.ts`). Postgres necesita la extensión instalada en la base de datos.

1. En el proyecto: **SQL Editor** → **New query**.
2. Ejecuta:

```sql
CREATE EXTENSION IF NOT EXISTS vector;
```

3. Verifica:

```sql
SELECT extname FROM pg_extension WHERE extname = 'vector';
```

Debe devolver una fila con `vector`. También puedes comprobarlo en **Database → Extensions**.

---

## 4. Ejecutar las migraciones con la cadena directa

`drizzle.config.ts:9-11` ya apunta a `DIRECT_URL`, así que no hay que editar el archivo. Pero ojo: ese archivo importa `dotenv/config`, que lee **`.env`**, no `.env.local`. Elige una de estas dos formas:

**Opción A (recomendada, no deja el secreto en el historial):**

```powershell
Copy-Item .env.local .env
npm run db:push
```

`.env` también está ignorado por Git. Si ya tenías un `.env`, asegúrate de que su `DIRECT_URL` sea la correcta antes de copiar.

**Opción B (variable solo en la sesión actual):**

```powershell
$env:DIRECT_URL = (Get-Content .env.local | Where-Object { $_ -match '^DIRECT_URL=' } | ForEach-Object { $_.Substring($_.IndexOf('=') + 1) })
npm run db:push
Remove-Item Env:\DIRECT_URL
```

**No ejecutes `db:push` con la cadena del pooler**: en modo transacción puede fallar a mitad de la migración. Si prefieres revisar el SQL antes de aplicarlo, usa `npm run db:generate` y ejecuta el archivo generado en `drizzle/` desde el SQL Editor con la conexión directa.

---

## 5. Storage: bucket y credenciales S3

1. **Storage → Buckets → New bucket.** Nombre: `nexo`. Crea el bucket como **privado**: el CRM guarda conversaciones y adjuntos de alumnos.
2. **Storage → S3 → Generate new access key.** Copia el *Access Key ID* y el *Secret Access Key* en ese momento; el secreto no se volverá a mostrar.
3. Copia también el **endpoint** y la **región** que indica esa misma página.
4. Completa `.env.local`:

| Variable | Valor que se copia del panel |
|---|---|
| `S3_ENDPOINT` | `https://<REF>.storage.supabase.co/storage/v1/s3` (el que muestra Storage → S3) |
| `S3_REGION` | La región que muestra Storage → S3 (por ejemplo, `us-east-1`) |
| `S3_BUCKET` | `nexo` |
| `S3_ACCESS_KEY` | Access Key ID generado |
| `S3_SECRET_KEY` | Secret Access Key generado |
| `S3_FORCE_PATH_STYLE` | `true` (obligatorio con Supabase Storage) |

Las S3 access keys tienen **acceso total a Storage y saltan RLS**. Supabase las describe explícitamente como credenciales de servidor: `src/lib/storage.ts` corre en el servidor, así que es el único sitio donde deben existir. No las escribas en `public/`, en un componente con `"use client"` ni en una variable con prefijo `NEXT_PUBLIC_`.

**Limitación conocida del código actual:** `getObjectUrl()` en `src/lib/storage.ts` construye la URL concatenando endpoint, bucket y clave. Con un bucket privado esa URL no será legible desde el navegador; la solución correcta es generar **URLs firmadas en el servidor**. Mientras no se implemente, el bucket privado protege los archivos pero la visualización de adjuntos no funcionará en producción. Si se decide hacer el bucket público para la clase, que sea con datos ficticios y se documenta como decisión temporal.

---

## 6. Política RLS mínima (una sola cuenta)

Supabase recomienda RLS en las tablas porque el panel expone una API REST (PostgREST) a la que cualquier navegador podría llamar con la llave `anon`. Nexo **no usa esa API**: se conecta a Postgres con `DATABASE_URL` y el cliente `postgres`, y el inicio de sesión es propio (tabla `agent` + JWT).

Para un despliegue de una sola cuenta la política mínima es: **RLS activo, cero políticas para `anon` y `authenticated`, y acceso de servidor con un rol con privilegios**. Eso significa que:

- El servidor de Nexo entra por la cadena de Postgres (rol `postgres`), que no está sujeto a RLS.
- Si en el futuro se usa la API REST de Supabase, se hace desde el servidor con `service_role`, que **salta RLS por diseño**. Su llave se guarda solo en el entorno del servidor.
- La llave `anon`/`publishable` puede ser pública por diseño de Supabase, pero Nexo no la necesita: no hay que añadirla al proyecto.

SQL de referencia para el SQL Editor (refuerzo, no sustituye al código de la app):

```sql
-- Drizzle no activa RLS automáticamente: lo hacemos para todas las tablas del esquema público.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $$;

-- Defensa en profundidad: nadie que use la API pública puede leer el CRM.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
```

No añadas políticas `CREATE POLICY ... TO anon` ni `TO authenticated`: con RLS activo y sin políticas, esos roles no ven filas. Para Storage, mantén el bucket `nexo` privado y no crees políticas de lectura pública; las operaciones de servidor usan las S3 access keys y las de usuario, si algún día se necesitan, irían por URLs firmadas.

---

## 7. Backups y restauración

**Opción gestionada.** En **Database → Backups** revisa las copias del plan contratado. En planes superiores hay restauración a un punto en el tiempo. Antes de borrar un proyecto, descarga una copia.

**Opción con herramientas nativas.** Funciona en cualquier plan y usa la cadena directa. Con la variable ya definida en la sesión (opción B del apartado 4):

```powershell
pg_dump --format=custom --no-owner --no-privileges "$env:DIRECT_URL" --file=nexo.backup
```

Para restaurar **en un proyecto nuevo o vacío**:

```powershell
CREATE EXTENSION IF NOT EXISTS vector;   # ejecutarlo antes en el SQL Editor del proyecto destino
pg_restore --clean --if-exists --no-owner --no-privileges --dbname="$env:DIRECT_URL" nexo.backup
```

La línea de SQL va en el SQL Editor; `pg_restore` va en la terminal. Puntos importantes:

- Restaurar **sobre una base con tráfico** puede sobrescribir datos recientes. Hazlo en ventana de mantenimiento o en un proyecto de prueba.
- La extensión `vector` debe existir antes de restaurar; `pg_dump` no la crea.
- Guarda el archivo `.backup` cifrado y fuera del repositorio; contiene los mismos datos sensibles que la base.
- Prueba una restauración completa al menos una vez. Un backup que nunca se restauró es una promesa, no una copia.

---

## 8. Tabla de variables

| Variable | Dónde se obtiene | Quién la usa | ¿Secreta? |
|---|---|---|---|
| `DATABASE_URL` | Connect → Transaction pooler | App (Drizzle / Postgres.js) | Sí |
| `DIRECT_URL` | Connect → Direct connection | `drizzle-kit`, `pg_dump`, `pg_restore` | Sí |
| `S3_ENDPOINT` | Storage → S3 | `src/lib/storage.ts` | No, pero no publicar |
| `S3_REGION` | Storage → S3 | `src/lib/storage.ts` | No |
| `S3_BUCKET` | Nombre elegido al crear el bucket | `src/lib/storage.ts` | No |
| `S3_ACCESS_KEY` | Storage → S3 (generada) | `src/lib/storage.ts` | Sí |
| `S3_SECRET_KEY` | Storage → S3 (generada) | `src/lib/storage.ts` | Sí |
| `S3_FORCE_PATH_STYLE` | Fijo: `true` | `src/lib/storage.ts` | No |

Variables que **no** vienen de Supabase pero que hay que cambiar antes de exponer la app: `JWT_SECRET`, `INGEST_TOKEN`, `CRON_SECRET`, `SEED_OWNER_PASSWORD` y las llaves de Telegram/Meta/OpenRouter. Los valores por defecto de `src/lib/env.ts` son solo de desarrollo.

---

## 9. Lista de verificación

- [ ] Proyecto creado en la región elegida y contraseña guardada en un gestor seguro.
- [ ] `DATABASE_URL` = cadena del pooler de transacciones (puerto 6543, usuario `postgres.<ref>`).
- [ ] `DIRECT_URL` = cadena directa (host `db.<ref>.supabase.co`, puerto 5432).
- [ ] Caracteres especiales de la contraseña codificados por porcentaje.
- [ ] `CREATE EXTENSION IF NOT EXISTS vector;` ejecutado y verificado.
- [ ] `npm run db:push` ejecutado con la cadena directa; tablas visibles en el Table Editor.
- [ ] Bucket `nexo` creado como privado.
- [ ] `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` y `S3_FORCE_PATH_STYLE=true` completados.
- [ ] RLS activo, sin políticas para `anon`/`authenticated`; ninguna llave `service_role` en el cliente.
- [ ] `node scripts/check-supabase.ts` → 8 configurados, 0 pendientes.
- [ ] `node scripts/check-supabase.ts --ping` → conexión correcta.
- [ ] Copia de seguridad descargada y restaurada una vez en un proyecto de prueba.
- [ ] `.env` y `.env.local` siguen fuera de Git.

Nota al ejecutar el script con Node 24: puede aparecer el aviso `MODULE_TYPELESS_PACKAGE_JSON` porque `package.json` no declara `"type": "module"`. Es un aviso de rendimiento, no un error de configuración; no cambies el tipo del paquete sin revisar antes la configuración de Next.js.

---

## 10. Problemas frecuentes

| Síntoma | Causa probable | Acción |
|---|---|---|
| `Tenant or user not found` | Usuario del pooler mal copiado | Usa `postgres.<ref>` y el host exactos del panel |
| `Password authentication failed` | Contraseña desactualizada o sin codificar | Resetea la contraseña o codifica los caracteres reservados |
| Error de prepared statements en la app | `DATABASE_URL` apunta a una conexión directa sin `prepare: false` | Usa el pooler y configuración `prepare: false` en el cliente |
| `db:push` falla a mitad | Se usó la cadena del pooler | Repite con `DIRECT_URL` |
| `type vector does not exist` | Falta la extensión | Ejecuta `CREATE EXTENSION IF NOT EXISTS vector;` |
| Adjuntos con URL que no carga | Bucket privado y `getObjectUrl()` sin firmar | Generar URLs firmadas en el servidor (pendiente en el código) |
| `CONNECT_TIMEOUT` | Red IPv4 sin pooler, región lejana o IP bloqueada | Prueba con el pooler y revisa la región |
