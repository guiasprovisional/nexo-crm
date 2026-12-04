/**
 * Checklist de configuración de Supabase para Nexo.
 *
 * Uso: node scripts/check-supabase.ts [--ping]
 *
 * Por defecto no abre conexiones: solo lee `.env.local` e imprime estados.
 * Con `--ping` prueba la cadena disponible con `postgres` e informa del
 * resultado. Nunca imprime valores: los secretos solo aparecen como
 * "configurado" o "pendiente", para poder compartir la salida sin filtrarlos.
 *
 * El archivo se ejecuta directamente con Node 24 (stripping de tipos), por eso
 * no usa el alias `@/` y no importa módulos del proyecto: Node ESM no resuelve
 * alias ni extensiones omitidas. La lógica de detección se mantiene pequeña y
 * equivalente a la de `src/lib/supabase.ts`.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { config } from "dotenv";
import postgres from "postgres";

// Silenciamos el aviso informativo de dotenv antes de cargarlo.
process.env.DOTENV_CONFIG_QUIET ??= "true";
await import("dotenv/config");

// Next.js da prioridad a `.env.local`; recargamos ese archivo con override para
// comprobar lo mismo que verá la aplicación, no un `.env` residual.
config({ path: resolve(process.cwd(), ".env.local"), quiet: true, override: true });

type Check = {
  name: string;
  label: string;
  value: string | undefined;
};

type Status = "configurado" | "pendiente";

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

function normalize(value: string): string {
  return value.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function isPlaceholder(value: string): boolean {
  const normalized = normalize(value);
  return (
    normalized.length === 0 ||
    PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(normalized)) ||
    normalized.includes("localhost") ||
    normalized.includes("127.0.0.1")
  );
}

function isPooler(value: string): boolean {
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase();
    return parsed.port === "6543" || host.includes("pooler") || host.includes("-pooler");
  } catch {
    return false;
  }
}

function statusOf(check: Check): Status {
  const value = check.value ?? "";
  if (isPlaceholder(value)) return "pendiente";
  if (check.name === "DIRECT_URL" && isPooler(value)) return "pendiente";
  if (
    (check.name === "S3_ACCESS_KEY" || check.name === "S3_SECRET_KEY") &&
    normalize(value) === "nexo"
  ) {
    return "pendiente";
  }
  if (check.name === "S3_FORCE_PATH_STYLE" && value !== "true") return "pendiente";
  return "configurado";
}

const checks: Check[] = [
  { name: "DATABASE_URL", label: "Pooler de transacciones (app)", value: process.env.DATABASE_URL },
  { name: "DIRECT_URL", label: "Conexión directa (migraciones)", value: process.env.DIRECT_URL },
  { name: "S3_ENDPOINT", label: "Endpoint S3 de Storage", value: process.env.S3_ENDPOINT },
  { name: "S3_REGION", label: "Región de Storage", value: process.env.S3_REGION },
  { name: "S3_BUCKET", label: "Bucket de adjuntos", value: process.env.S3_BUCKET },
  { name: "S3_ACCESS_KEY", label: "Access key (solo servidor)", value: process.env.S3_ACCESS_KEY },
  { name: "S3_SECRET_KEY", label: "Secret key (solo servidor)", value: process.env.S3_SECRET_KEY },
  { name: "S3_FORCE_PATH_STYLE", label: "Estilo de ruta S3 (true)", value: process.env.S3_FORCE_PATH_STYLE },
];

const NOTES: Record<string, string> = {
  DATABASE_URL: "Copia la cadena Transaction pooler (puerto 6543) y desactiva prepared statements en el cliente.",
  DIRECT_URL: "Copia la cadena Direct connection (db.<ref>.supabase.co:5432); nunca debe apuntar al pooler.",
  S3_ENDPOINT: "Usa https://<ref>.storage.supabase.co/storage/v1/s3.",
  S3_REGION: "Copia la región que muestra Storage → S3 en el panel de Supabase.",
  S3_BUCKET: "Crea el bucket nexo en Storage antes de subir adjuntos.",
  S3_ACCESS_KEY: "Genera un par de S3 access keys en Storage → S3; son solo para el servidor.",
  S3_SECRET_KEY: "Genera un par de S3 access keys en Storage → S3; son solo para el servidor.",
  S3_FORCE_PATH_STYLE: "Supabase Storage necesita forcePathStyle=true.",
};

/** Los errores de red se resumen por código: el mensaje original puede incluir datos de la cadena. */
function describePingError(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code: unknown }).code;
    if (typeof code === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(code)) {
      const hints: Record<string, string> = {
        CONNECT_TIMEOUT: "sin respuesta; revisa red, región y pooler",
        "28P01": "contraseña incorrecta",
        "28000": "usuario o host rechazado",
      };
      return `${code}${hints[code] ? ` · ${hints[code]}` : ""}`;
    }
  }
  return "error desconocido";
}

async function ping(): Promise<void> {
  const target = checks.find((check) => statusOf(check) === "configurado" && check.name === "DATABASE_URL")
    ?? checks.find((check) => statusOf(check) === "configurado" && check.name === "DIRECT_URL");

  if (!target || !target.value) {
    console.log("\nPing: omitido. No hay una URL de Supabase configurada para probar.");
    process.exitCode = 1;
    return;
  }

  // El pooler de transacción no admite prepared statements y exige SSL.
  const client = postgres(target.value, {
    max: 1,
    prepare: false,
    ssl: "require",
    connect_timeout: 10,
    idle_timeout: 5,
  });

  console.log(`\nPing: probando la conexión con ${target.name} (sin mostrar la cadena)...`);
  try {
    await client.unsafe("select 1 as ok");
    console.log("Ping: conexión correcta.");
  } catch (error: unknown) {
    console.log(`Ping: error de conexión (${describePingError(error)}).`);
    process.exitCode = 1;
  } finally {
    await client.end({ timeout: 5 });
  }
}

console.log("Nexo · checklist de Supabase");
console.log(".env.local: " + (existsSync(resolve(process.cwd(), ".env.local")) ? "encontrado" : "no encontrado"));
console.log("Red: " + (process.argv.includes("--ping") ? "habilitada por --ping" : "desactivada") + "\n");

let configurados = 0;
for (const check of checks) {
  const status = statusOf(check);
  if (status === "configurado") configurados += 1;
  console.log(`[${status}] ${check.name.padEnd(20)} ${check.label}`);
}

const pendientes = checks.length - configurados;
console.log(`\nResumen: ${configurados} configurados, ${pendientes} pendientes.`);

if (pendientes > 0) {
  console.log("\nObservaciones (sin valores):");
  for (const check of checks) {
    if (statusOf(check) === "pendiente") console.log(`- ${check.name}: ${NOTES[check.name]}`);
  }
  process.exitCode = 1;
}

if (process.argv.includes("--ping")) await ping();
