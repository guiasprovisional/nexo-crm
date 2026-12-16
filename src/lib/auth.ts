/**
 * Autenticación de agentes: contraseñas con bcrypt y sesiones JWT HS256 (jose).
 * El token viaja en la cookie `nexo_token` o en `Authorization: Bearer`.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { compare, hash } from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { agents, apiTokens, auditLogs, type Agent } from "@/db/schema";
import { db } from "@/lib/db";
import { env, assertProductionSecrets } from "@/lib/env";

export const TOKEN_COOKIE = "nexo_token";
const TOKEN_TTL = "7d";
const secretKey = new TextEncoder().encode(env.JWT_SECRET);
const ClaimsSchema = z.object({ agentId: z.string().uuid() });

export type AuthError = Error & { code: string };

function authError(code: "UNAUTHORIZED" | "FORBIDDEN" | "RATE_LIMITED", message: string): AuthError {
  const error = new Error(message) as AuthError;
  error.code = code;
  return error;
}

/** Roles que pueden administrar canales, borrar contactos y leer la auditoría. */
export function isAdminRole(role: string): boolean {
  return role === "owner" || role === "admin";
}

export async function hashPassword(plain: string): Promise<string> {
  return hash(plain, 12);
}

export async function verifyPassword(plain: string, passwordHash: string): Promise<boolean> {
  try {
    return await compare(plain, passwordHash);
  } catch {
    return false;
  }
}

/** Devuelve un JWT firmado. Guardar el `agentId` en el claim evita consultar por email. */
export async function signToken(agentId: string): Promise<string> {
  return new SignJWT({ agentId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(TOKEN_TTL)
    .sign(secretKey);
}

/** Verifica firma y expiración. Devuelve el agentId, o null si el token no sirve. */
export async function verifyToken(token: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, secretKey, { algorithms: ["HS256"] });
    const parsed = ClaimsSchema.safeParse(payload);
    return parsed.success ? parsed.data.agentId : null;
  } catch {
    return null;
  }
}

function readToken(req: Request): string | null {
  const header = req.headers.get("authorization");
  if (header?.toLowerCase().startsWith("bearer ")) {
    const token = header.slice(7).trim();
    if (token) return token;
  }
  const cookies = req.headers.get("cookie");
  if (cookies) {
    for (const part of cookies.split(";")) {
      const [name, ...rest] = part.trim().split("=");
      if (name === TOKEN_COOKIE) {
        try {
          return decodeURIComponent(rest.join("="));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

/** Resuelve el agente autenticado de la petición; null cuando no hay sesión válida. */
export async function getAgentFromRequest(req: Request): Promise<Agent | null> {
  const token = readToken(req);
  if (!token) return null;
  const agentId = await verifyToken(token);
  return agentId ? findActiveAgent(agentId) : null;
}

/** El agente existe y sigue activo. Un JWT válido no basta: se consulta en cada petición. */
export async function findActiveAgent(agentId: string): Promise<Agent | null> {
  try {
    const [agent] = await db.select().from(agents).where(eq(agents.id, agentId)).limit(1);
    return agent && agent.active ? agent : null;
  } catch {
    return null;
  }
}

/**
 * Identidad del token de API. No es ningún agente de la base de datos: así nunca
 * suplanta al owner ni a otra persona, y su rol no supera ninguna comprobación.
 */
const API_PRINCIPAL: Agent = {
  id: "00000000-0000-0000-0000-000000000000",
  workspaceId: "00000000-0000-0000-0000-000000000000",
  email: "api-token",
  passwordHash: "",
  displayName: "Token de API",
  role: "api",
  avatarUrl: null,
  active: true,
  lastSeenAt: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
};

function presentsApiToken(req: Request): boolean {
  if (!env.API_ACCESS_TOKEN) return false;
  const header = req.headers.get("authorization") ?? "";
  const presented = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  return (
    presented.length > 0 &&
    timingSafeEqual(
      createHash("sha256").update(presented).digest(),
      createHash("sha256").update(env.API_ACCESS_TOKEN).digest(),
    )
  );
}

// ---------------------------------------------------------------------------
// Claves de API de administración (tabla `apiToken`)
// ---------------------------------------------------------------------------

export const API_KEY_PREFIX = "nexo_";
const API_KEY_REQUESTS_PER_MINUTE = 120;

export function generateApiKey(): string {
  return `${API_KEY_PREFIX}${randomBytes(32).toString("base64url")}`;
}

/** Solo se guarda este hash. La clave tiene 256 bits aleatorios: no necesita bcrypt. */
export function hashApiKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

/**
 * Freno ligero en memoria por IP. En serverless es por instancia; la defensa
 * definitiva es el gateway de Vercel. No guarda la IP en disco ni en logs.
 */
export function isRateLimited(req: Request, scope: string, max: number, windowMs: number): boolean {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "local";
  const key = `${scope}:${ip}`;
  const now = Date.now();
  const current = rateBuckets.get(key);
  if (!current || current.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return false;
  }
  current.count += 1;
  return current.count > max;
}

/**
 * Actor de `Authorization: Bearer nexo_…`, o null si la petición no trae una clave.
 * Lanza UNAUTHORIZED si es desconocida o está revocada, y RATE_LIMITED si se abusa.
 * El rol es siempre `admin`, nunca `owner`.
 */
export async function getApiKeyActor(req: Request): Promise<Agent | null> {
  const header = req.headers.get("authorization") ?? "";
  const presented = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  if (!presented.startsWith(API_KEY_PREFIX)) return null;
  if (isRateLimited(req, "api-key", API_KEY_REQUESTS_PER_MINUTE, 60_000)) {
    throw authError("RATE_LIMITED", "Demasiadas solicitudes. Inténtalo de nuevo en unos minutos.");
  }

  // Una sola sentencia: comprueba que siga vigente y anota el último uso.
  const [key] = await db
    .update(apiTokens)
    .set({ lastUsedAt: new Date() })
    .where(and(eq(apiTokens.tokenHash, hashApiKey(presented)), isNull(apiTokens.revokedAt)))
    .returning({ id: apiTokens.id, name: apiTokens.name, workspaceId: apiTokens.workspaceId });
  if (!key) throw authError("UNAUTHORIZED", "Clave de API inválida o revocada.");

  const actor = `api-key:${key.name} (${key.id.slice(0, 8)})`;
  // Varias rutas de escritura no auditan: así toda escritura con clave deja rastro.
  if (req.method !== "GET" && req.method !== "HEAD") {
    await db.insert(auditLogs).values({
      workspaceId: key.workspaceId,
      actor,
      action: "api_key.request",
      resourceId: new URL(req.url).pathname,
      metadata: { method: req.method },
    });
  }

  return {
    // Una clave no es una fila de `agent`. Con id nulo, approverAgentId,
    // senderAgentId y authorAgentId quedan vacíos en lugar de romper la FK.
    id: null as unknown as string,
    workspaceId: key.workspaceId,
    email: actor,
    passwordHash: "",
    displayName: key.name,
    role: "admin",
    avatarUrl: null,
    active: true,
    lastSeenAt: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
}

/**
 * Igual que getAgentFromRequest pero falla con `code = UNAUTHORIZED`.
 * Acepta también API_ACCESS_TOKEN para sistemas externos, con mínimo privilegio:
 * solo lectura (GET/HEAD) y sin rol de administración. Cualquier escritura,
 * incluida la decisión de propuestas, falla con `code = FORBIDDEN`.
 * También acepta las claves de API de administración (ver getApiKeyActor).
 */
export async function requireAgent(req: Request): Promise<Agent> {
  assertProductionSecrets();
  const agent = await getAgentFromRequest(req);
  if (agent) return agent;
  if (presentsApiToken(req)) {
    if (req.method !== "GET" && req.method !== "HEAD") {
      throw authError("FORBIDDEN", "El token de API es de solo lectura.");
    }
    return { ...API_PRINCIPAL };
  }
  const keyActor = await getApiKeyActor(req);
  if (keyActor) return keyActor;
  throw authError("UNAUTHORIZED", "Se requiere autenticación");
}
