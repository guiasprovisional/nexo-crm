import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { env, assertProductionSecrets } from "@/lib/env";
import { findActiveAgent, getApiKeyActor, isAdminRole, isRateLimited, verifyToken } from "@/lib/auth";
import type { Agent } from "@/db/schema";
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
  const session = await resolveSession(req);
  return session instanceof Response ? session : null;
}

const adminOnly = () => bad("FORBIDDEN", "Solo un propietario o administrador puede realizar esta acción.", 403);

/**
 * Sesión con rol owner o admin, o una clave de API de administración.
 * API_ACCESS_TOKEN no sirve aquí.
 */
export async function requireAdmin(req: Request): Promise<Response | null> {
  const session = await resolveSession(req);
  if (session instanceof Response) return session;
  return isAdminRole(session.role) ? null : adminOnly();
}

/**
 * Solo una persona con sesión y rol owner o admin: ninguna clave ni token.
 * Para gestionar claves de API (y cualquier gestión de agentes).
 */
export async function requireAdminSession(req: Request): Promise<Agent | Response> {
  const session = await resolveSession(req, false);
  if (session instanceof Response) return session;
  return isAdminRole(session.role) ? session : adminOnly();
}

/** El actor autenticado, o la respuesta de error que corresponde devolver. */
async function resolveSession(req: Request, allowApiKeys = true): Promise<Agent | Response> {
  assertProductionSecrets();
  if (allowApiKeys) {
    try {
      const keyActor = await getApiKeyActor(req);
      if (keyActor) return keyActor;
    } catch (error) {
      return handleError(error);
    }
  }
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
  const agent = agentId ? await findActiveAgent(agentId) : null;
  if (!agent) return bad("UNAUTHORIZED", "Sesión vencida.", 401);
  return agent;
}

/** Comparación en tiempo constante para tokens compartidos entre sistemas. */
export function safeEqualText(a: string, b: string): boolean {
  const left = createHash("sha256").update(a).digest();
  const right = createHash("sha256").update(b).digest();
  return timingSafeEqual(left, right);
}

/** Respuesta 429 cuando una IP supera el límite de `scope` (ver isRateLimited). */
export function rateLimit(req: Request, scope: string, max: number, windowMs: number): Response | null {
  return isRateLimited(req, scope, max, windowMs)
    ? bad("RATE_LIMITED", "Demasiadas solicitudes. Inténtalo de nuevo en unos minutos.", 429)
    : null;
}

/** Bearer token de un sistema externo (API REST o n8n). */
export function requireBearerToken(req: Request, expected: string, code = "UNAUTHORIZED"): Response | null {
  if (!expected) return bad("NOT_CONFIGURED", "Esta integración no está configurada.", 503);
  const header = req.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  if (!token || !safeEqualText(token, expected)) return bad(code, "Credencial inválida.", 401);
  return null;
}

/**
 * Los errores de Drizzle incluyen la consulta y sus parámetros (datos de
 * clientes): en ese caso solo se registra la causa.
 */
function logMessage(error: unknown): string {
  if (!(error instanceof Error)) return "Error desconocido";
  if (!("params" in error) && !error.message.startsWith("Failed query:")) return error.message;
  if (!(error.cause instanceof Error)) return "Falló una consulta a la base de datos.";
  // Postgres cita el valor rechazado, p. ej. `invalid input syntax for type uuid: "..."`.
  return `Consulta fallida: ${error.cause.message.replace(/(: |^value )".*"/s, '$1"[...]"')}`;
}

export function handleError(error: unknown) {
  const message = error instanceof Error ? error.message : "Error desconocido";
  if (message === "BODY_INVALID") return bad("BODY_INVALID", "El cuerpo de la petición debe ser JSON válido.", 400);
  const code = error && typeof error === "object" && "code" in error ? String((error as { code: unknown }).code) : "";
  if (message === "UNAUTHORIZED" || code === "UNAUTHORIZED") {
    return bad("UNAUTHORIZED", "Inicia sesión para continuar.", 401);
  }
  if (code === "FORBIDDEN") return bad("FORBIDDEN", message, 403);
  if (code === "RATE_LIMITED") return bad("RATE_LIMITED", message, 429);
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
  console.error("[api]", redactSecrets(logMessage(error), secretValues));
  return bad("INTERNAL_ERROR", "Ocurrió un error inesperado.", 500);
}
