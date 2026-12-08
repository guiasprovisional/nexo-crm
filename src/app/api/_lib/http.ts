import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { env, assertProductionSecrets } from "@/lib/env";
import { verifyToken } from "@/lib/auth";
import { redactSecrets } from "@/lib/secrets";

export function ok<T>(data: T, status = 200) {
  return NextResponse.json({ data }, { status });
}

export function bad(code: string, message: string, status = 400, details?: unknown) {
  return NextResponse.json({ error: { code, message, details } }, { status });
}

export async function body<T = Record<string, unknown>>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new Error("BODY_INVALID");
  }
}

/**
 * Toda la API del dashboard exige sesión, también en desarrollo: un CRM con
 * datos de clientes no puede depender de que el servidor esté en producción
 * para protegerse. El widget y los webhooks usan sus propias credenciales.
 */
export async function requireSession(req: Request): Promise<Response | null> {
  assertProductionSecrets();
  const header = req.headers.get("authorization");
  let token: string | null = null;

  if (header?.toLowerCase().startsWith("bearer ")) {
    token = header.slice(7).trim();
  } else {
    const cookie = req.headers.get("cookie") ?? "";
    const match = cookie.match(/(?:^|;\s*)nexo_token=([^;]+)/);
    if (match) {
      try {
        token = decodeURIComponent(match[1]);
      } catch {
        token = null;
      }
    }
  }

  if (!token) return bad("UNAUTHORIZED", "Inicia sesión para continuar.", 401);
  const agentId = await verifyToken(token);
  if (!agentId) return bad("UNAUTHORIZED", "Sesión vencida.", 401);
  return null;
}

/** Comparación en tiempo constante para tokens compartidos entre sistemas. */
export function safeEqualText(a: string, b: string): boolean {
  const left = createHash("sha256").update(a).digest();
  const right = createHash("sha256").update(b).digest();
  return timingSafeEqual(left, right);
}

/**
 * Limitación ligera en memoria. En serverless es por instancia, por eso se
 * usa solo como freno de fuerza bruta/spam; la defensa definitiva es el
 * gateway de Vercel. No almacena IP en disco ni en logs.
 */
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(req: Request, scope: string, max: number, windowMs: number): Response | null {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "local";
  const key = `${scope}:${ip}`;
  const now = Date.now();
  const current = rateBuckets.get(key);
  if (!current || current.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return null;
  }
  current.count += 1;
  if (current.count > max) {
    return bad("RATE_LIMITED", "Demasiadas solicitudes. Inténtalo de nuevo en unos minutos.", 429);
  }
  return null;
}

/** Bearer token de un sistema externo (API REST o n8n). */
export function requireBearerToken(req: Request, expected: string, code = "UNAUTHORIZED"): Response | null {
  if (!expected) return bad("NOT_CONFIGURED", "Esta integración no está configurada.", 503);
  const header = req.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  if (!token || !safeEqualText(token, expected)) return bad(code, "Credencial inválida.", 401);
  return null;
}

export function handleError(error: unknown) {
  const message = error instanceof Error ? error.message : "Error desconocido";
  if (message === "BODY_INVALID") return bad("BODY_INVALID", "El cuerpo de la petición debe ser JSON válido.", 400);
  const code = error && typeof error === "object" && "code" in error ? String((error as { code: unknown }).code) : "";
  if (message === "UNAUTHORIZED" || code === "UNAUTHORIZED") {
    return bad("UNAUTHORIZED", "Inicia sesión para continuar.", 401);
  }
  const secretValues = [
    env.JWT_SECRET,
    env.INGEST_TOKEN,
    env.CRON_SECRET,
    env.TELEGRAM_BOT_TOKEN,
    env.WHATSAPP_ACCESS_TOKEN,
    env.INSTAGRAM_ACCESS_TOKEN,
    env.OPENROUTER_API_KEY,
    env.S3_SECRET_KEY,
  ].filter(Boolean);
  console.error("[api]", redactSecrets(message, secretValues));
  return bad("INTERNAL_ERROR", "Ocurrió un error inesperado.", 500);
}
