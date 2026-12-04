/**
 * Utilidades de secretos, exclusivamente para código de servidor.
 *
 * No importamos `@/lib/env` en tiempo de ejecución: solo tomamos su tipo con
 * `import type`, así que ningún valor secreto puede entrar en un bundle de
 * cliente por culpa de un import accidental de este archivo. Las funciones que
 * leen `process.env` además comprueban que no estemos en el navegador.
 */
import type { env as serverEnv } from "@/lib/env";

/** Nombres de las variables declaradas en `src/lib/env.ts`. */
type EnvName = keyof typeof serverEnv;

/**
 * Lista espejo de `EnvSchema` en `env.ts`. `satisfies` avisa si un nombre deja
 * de existir allí; la aserción de abajo avisa si `env.ts` gana una variable
 * nueva que todavía no esté documentada aquí.
 */
const ENV_NAMES = [
  "DATABASE_URL",
  "DIRECT_URL",
  "JWT_SECRET",
  "APP_URL",
  "INGEST_TOKEN",
  "CRON_SECRET",
  "OPENROUTER_API_KEY",
  "OPENROUTER_MODEL",
  "EMBEDDING_MODEL",
  "AI_ENABLED",
  "AI_MAX_TOKENS",
  "AI_PROPOSAL_TTL_MINUTES",
  "AI_MONTHLY_BUDGET_USD",
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_WEBHOOK_SECRET",
  "TELEGRAM_APPROVER_CHAT_IDS",
  "WHATSAPP_PHONE_NUMBER_ID",
  "WHATSAPP_BUSINESS_ACCOUNT_ID",
  "WHATSAPP_ACCESS_TOKEN",
  "WHATSAPP_VERIFY_TOKEN",
  "WHATSAPP_API_VERSION",
  "INSTAGRAM_APP_ID",
  "INSTAGRAM_APP_SECRET",
  "INSTAGRAM_ACCESS_TOKEN",
  "INSTAGRAM_VERIFY_TOKEN",
  "INSTAGRAM_API_VERSION",
  "EMAIL_IMAP_HOST",
  "EMAIL_IMAP_PORT",
  "EMAIL_IMAP_USER",
  "EMAIL_IMAP_PASS",
  "EMAIL_SMTP_HOST",
  "EMAIL_SMTP_PORT",
  "EMAIL_SMTP_USER",
  "EMAIL_SMTP_PASS",
  "EMAIL_FROM",
  "S3_ENDPOINT",
  "S3_REGION",
  "S3_BUCKET",
  "S3_ACCESS_KEY",
  "S3_SECRET_KEY",
  "S3_FORCE_PATH_STYLE",
  "OUTBOUND_WEBHOOK_URL",
  "OUTBOUND_WEBHOOK_SECRET",
  "API_ACCESS_TOKEN",
  "N8N_WEBHOOK_TOKEN",
  "SEED_OWNER_PASSWORD",
  "NODE_ENV",
  "LOG_LEVEL",
] as const satisfies readonly EnvName[];

type MissingEnvNames = Exclude<EnvName, (typeof ENV_NAMES)[number]>;

// Si `env.ts` añade una variable, esta línea falla en el typecheck hasta que
// se añada su nombre a ENV_NAMES. No es un valor secreto, es solo una aserción.
const assertAllEnvNames: Record<MissingEnvNames, true> = {};
void assertAllEnvNames;

/** Marcadores típicos de texto que aún no se ha sustituido por un secreto real. */
const PLACEHOLDER_MARKERS = [
  "pega aqui",
  "cambia esto",
  "dev only",
  "change me",
  "nexo123",
  "placeholder",
  "reemplaza",
  "tudominio",
] as const;

/** Valores por defecto del repo que son aceptables en local, nunca en producción. */
const INSECURE_DEFAULTS = new Set(
  [
    "dev-ingest-token",
    "dev-cron-secret",
    "nexo",
    "http://localhost:3000",
    "http://localhost:9000",
    "postgres://nexo:nexo@localhost:5432/nexo",
  ].map(normalize),
);

const REDACTION = "[REDACTED]";

function assertServerOnly(): void {
  if (typeof window !== "undefined") {
    throw new Error("Este módulo solo puede ejecutarse en el servidor");
  }
}

/** Normaliza acentos, guiones y guiones bajos para comparar marcadores. */
function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[-_]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isPlaceholderText(value: string): boolean {
  const normalized = normalize(value);
  return PLACEHOLDER_MARKERS.some((marker) => normalized.includes(marker));
}

function isInsecureDefault(value: string): boolean {
  return INSECURE_DEFAULTS.has(normalize(value));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Sustituye secretos literales y sus variantes codificadas en URL por `[REDACTED]`.
 * Las variantes más largas van primero para que una rotación no deje fragmentos
 * del valor anterior cuando un secreto contiene a otro.
 */
export function redactSecrets(text: string, secrets: string[]): string {
  assertServerOnly();
  const variants = new Set<string>();

  for (const secret of secrets) {
    if (secret.length === 0 || secret.trim().length === 0) continue;
    const encoded = encodeURIComponent(secret);
    const forms = [secret, encoded, encoded.replace(/%20/gi, "+")];
    for (const form of forms) {
      variants.add(form);
      // Los proxies y los logs pueden usar hexadecimal en minúsculas o mayúsculas.
      variants.add(form.replace(/%[0-9a-f]{2}/gi, (match) => match.toLowerCase()));
      variants.add(form.replace(/%[0-9a-f]{2}/gi, (match) => match.toUpperCase()));
    }
  }

  if (variants.size === 0) return text;

  const pattern = [...variants]
    .sort((left, right) => right.length - left.length)
    .map(escapeRegExp)
    .join("|");
  return text.replace(new RegExp(pattern, "g"), REDACTION);
}

/**
 * Resumen seguro para diagnosticar la configuración: solo nombre y estado.
 * Nunca devuelve valores, ni siquiera enmascarados.
 */
export function safeEnvSummary(): Record<string, string> {
  assertServerOnly();
  const summary: Record<string, string> = {};

  for (const name of ENV_NAMES) {
    const value = process.env[name];
    if (!value || value.trim().length === 0) {
      summary[name] = "missing";
    } else if (isPlaceholderText(value) || isInsecureDefault(value)) {
      summary[name] = "placeholder";
    } else {
      summary[name] = "set";
    }
  }

  return summary;
}

/**
 * Exige un valor real antes de usar una credencial. Con `productionOnly = true`
 * solo se comprueba en producción, útil para integraciones opcionales en local.
 */
export function requireConfigured(name: string, value: string, productionOnly = false): void {
  assertServerOnly();
  const production = process.env.NODE_ENV === "production";
  if (productionOnly && !production) return;

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new Error(`Variable de entorno ${name} no configurada (valor vacío).`);
  }
  if (isPlaceholderText(trimmed)) {
    throw new Error(`Variable de entorno ${name} contiene un valor de ejemplo o sin cambiar.`);
  }
  if (production && isInsecureDefault(trimmed)) {
    throw new Error(`Variable de entorno ${name} usa un valor por defecto inseguro en producción.`);
  }
}

/** Enmascara un valor dejando únicamente los cuatro últimos caracteres. */
export function maskSecretValue(value: string): string {
  assertServerOnly();
  if (value.length === 0) return "";
  if (value.length <= 4) return "*".repeat(value.length);
  const stars = "*".repeat(Math.min(8, value.length - 4));
  return `${stars}${value.slice(-4)}`;
}
