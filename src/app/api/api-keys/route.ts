import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { apiTokens } from "@/db/schema";
import { generateApiKey, hashApiKey } from "@/lib/auth";
import { db } from "@/lib/db";
import { recordAudit } from "@/lib/repository";
import { ok, bad, body, handleError, requireAdminSession } from "../_lib/http";

export const dynamic = "force-dynamic";

const CreateSchema = z.object({ name: z.string().trim().min(1).max(60) });

/** Nunca selecciona `tokenHash`: el navegador no lo necesita. */
export async function GET(req: Request) {
  try {
    const admin = await requireAdminSession(req);
    if (admin instanceof Response) return admin;
    const keys = await db
      .select({
        id: apiTokens.id,
        name: apiTokens.name,
        createdAt: apiTokens.createdAt,
        lastUsedAt: apiTokens.lastUsedAt,
        revokedAt: apiTokens.revokedAt,
      })
      .from(apiTokens)
      .where(eq(apiTokens.workspaceId, admin.workspaceId))
      .orderBy(desc(apiTokens.createdAt));
    return ok(keys);
  } catch (error) {
    return handleError(error);
  }
}

/** La clave en claro solo viaja en esta respuesta; se guarda su SHA-256. */
export async function POST(req: Request) {
  try {
    const admin = await requireAdminSession(req);
    if (admin instanceof Response) return admin;
    const parsed = CreateSchema.safeParse(await body(req));
    if (!parsed.success) return bad("INVALID_KEY_NAME", "Escribe un nombre de 1 a 60 caracteres.", 400);

    const key = generateApiKey();
    const [created] = await db
      .insert(apiTokens)
      .values({ workspaceId: admin.workspaceId, name: parsed.data.name, tokenHash: hashApiKey(key) })
      .returning({ id: apiTokens.id, name: apiTokens.name, createdAt: apiTokens.createdAt });
    await recordAudit(admin.email, "api_key.created", created.id, { name: created.name });

    const response = ok({ ...created, key }, 201);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    return handleError(error);
  }
}
