/**
 * Comprobaciones de configuración de Supabase, SOLO para el servidor.
 *
 * Nexo no usa el SDK de Supabase: habla con Postgres por `DATABASE_URL` y con
 * Storage por la API compatible con S3. Por eso aquí no hay llaves anon,
 * publishable ni service_role; exponer cualquiera de ellas al navegador
 * saltaría las políticas RLS. Este módulo solo lee `env` y devuelve texto:
 * nunca imprime ni devuelve el valor de un secreto.
 */
import { env } from "@/lib/env";

/** Quita acentos y normaliza para detectar marcadores como `PEGA_AQUÍ`. */
function normalize(value: string): string {
  return value.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/**
 * Marcadores típicos de un `.env.example` sin rellenar. Se comprueban por
 * texto, no por valor exacto, porque cada persona escribe el marcador de otra
 * forma (`PEGA_AQUÍ`, `[TU_KEY]`, `<project-ref>`, ...).
 */
const PLACEHOLDER_PATTERNS: readonly RegExp[] = [
  /pega(r)?[_ -]?aqui/,
  /cambia[_ -]?esto/,
  /dev[_ -]?only/,
  /your[_ -]?(project|key|bucket|access|secret|password)/,
  /tu[_ -]?(proyecto|dominio|key|bucket|password)/,
  /placeholder/,
  /example\.(com|org|net)/,
  /\[[^\]]+\]/,
  /<[^>]+>/,
  /^x{4,}$/,
  /^test[_ -]?key$/,
];

/** Detecta huecos sin rellenar y valores que en realidad son de desarrollo local. */
function isPlaceholderOrExample(value: string): boolean {
  const normalized = normalize(value);
  return (
    normalized.length === 0 ||
    PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(normalized)) ||
    normalized.includes("localhost") ||
    normalized.includes("127.0.0.1")
  );
}

/**
 * El host del pooler compartido incluye `pooler`; el puerto 6543 también
 * delata un pooler (incluido el dedicado de Supabase). Neon usa `-pooler`.
 * La comprobación evita que una migración se ejecute en modo transacción.
 */
function isPoolerUrl(value: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  return parsed.port === "6543" || host.includes("pooler") || host.includes("-pooler");
}

/** Devuelve las dos cadenas con nombres explícitos para no confundirlas. */
export function getDatabaseUrls(): { directUrl: string; pooledUrl: string } {
  return { directUrl: env.DIRECT_URL, pooledUrl: env.DATABASE_URL };
}

/**
 * Devuelve una lista de problemas legibles; vacía significa "listo para usar".
 * Los mensajes nombran la variable, nunca su contenido, para poder pegar la
 * salida en un foro o en un chat sin filtrar credenciales.
 */
export function assertSupabaseConfig(): string[] {
  const { directUrl, pooledUrl } = getDatabaseUrls();
  const problems: string[] = [];

  if (isPlaceholderOrExample(directUrl)) {
    problems.push(
      "DIRECT_URL: falta o sigue siendo un valor de ejemplo; pega la cadena directa de Supabase (Connect → Direct connection).",
    );
  } else if (isPoolerUrl(directUrl)) {
    problems.push(
      "DIRECT_URL apunta al pooler: las migraciones y pg_dump necesitan la conexión directa (db.<ref>.supabase.co:5432).",
    );
  }

  if (isPlaceholderOrExample(pooledUrl)) {
    problems.push(
      "DATABASE_URL: falta o sigue siendo un valor de ejemplo; pega la cadena del pooler de transacciones (Connect → Transaction pooler).",
    );
  }

  if (isPlaceholderOrExample(env.S3_ENDPOINT)) {
    problems.push(
      "S3_ENDPOINT: falta o apunta al entorno local; usa https://<ref>.storage.supabase.co/storage/v1/s3.",
    );
  }

  if (isPlaceholderOrExample(env.S3_REGION)) {
    problems.push("S3_REGION: falta o es un ejemplo; copia la región que muestra la configuración S3 de Supabase.");
  }

  if (env.S3_BUCKET.trim().length === 0) {
    problems.push("S3_BUCKET: está vacío; crea el bucket nexo en Storage.");
  } else if (isPlaceholderOrExample(env.S3_BUCKET)) {
    problems.push("S3_BUCKET: parece un ejemplo; usa el nombre real del bucket creado en Storage.");
  }

  // `nexo` es el valor por defecto de env.ts para la credencial de MinIO local.
  // Si sigue ahí, Supabase Storage rechazará la petición.
  const s3Credentials = [
    ["S3_ACCESS_KEY", env.S3_ACCESS_KEY],
    ["S3_SECRET_KEY", env.S3_SECRET_KEY],
  ] as const;
  for (const [name, value] of s3Credentials) {
    if (isPlaceholderOrExample(value) || normalize(value) === "nexo") {
      problems.push(`${name}: falta o sigue siendo una credencial local; genera S3 access keys en Storage → S3.`);
    }
  }

  if (env.S3_FORCE_PATH_STYLE !== "true") {
    problems.push("S3_FORCE_PATH_STYLE: debe ser true para el endpoint S3 de Supabase.");
  }

  return problems;
}
