/**
 * Autenticación de agentes: contraseñas con bcrypt y sesiones JWT HS256 (jose).
 * El token viaja en la cookie `nexo_token` o en `Authorization: Bearer`.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { compare, hash } from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { agents, type Agent } from "@/db/schema";
import { db } from "@/lib/db";
import { env, assertProductionSecrets } from "@/lib/env";

export const TOKEN_COOKIE = "nexo_token";
const TOKEN_TTL = "7d";
const secretKey = new TextEncoder().encode(env.JWT_SECRET);
const ClaimsSchema = z.object({ agentId: z.string().uuid() });

export type AuthError = Error & { code: string };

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
  if (!agentId) return null;
  try {
    const [agent] = await db.select().from(agents).where(eq(agents.id, agentId)).limit(1);
    return agent && agent.active ? agent : null;
  } catch {
    return null;
  }
}

/**
 * Igual que getAgentFromRequest pero falla con `code = UNAUTHORIZED`.
 * Acepta también el token de API (API_ACCESS_TOKEN) para sistemas externos:
 * se resuelve al primer agente activo, sin exponer credenciales de Supabase.
 */
export async function requireAgent(req: Request): Promise<Agent> {
  assertProductionSecrets();
  let agent = await getAgentFromRequest(req);
  if (!agent && env.API_ACCESS_TOKEN) {
    const header = req.headers.get("authorization") ?? "";
    const presented = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
    const matches =
      presented.length > 0 &&
      timingSafeEqual(
        createHash("sha256").update(presented).digest(),
        createHash("sha256").update(env.API_ACCESS_TOKEN).digest(),
      );
    if (matches) {
      [agent] = await db
        .select()
        .from(agents)
        .where(and(eq(agents.active, true)))
        .orderBy(asc(agents.displayName))
        .limit(1);
    }
  }
  if (!agent) {
    const error = new Error("Se requiere autenticación") as AuthError;
    error.code = "UNAUTHORIZED";
    throw error;
  }
  return agent;
}
