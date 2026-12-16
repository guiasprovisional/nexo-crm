import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { apiTokens } from "@/db/schema";
import { db } from "@/lib/db";
import { recordAudit } from "@/lib/repository";
import { ok, bad, handleError, requireAdminSession } from "../../_lib/http";

export const dynamic = "force-dynamic";

/** Revocar conserva la fila (nombre y fechas); la clave deja de autenticar al instante. */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdminSession(req);
    if (admin instanceof Response) return admin;
    const { id } = await params;
    const [revoked] = z.string().uuid().safeParse(id).success
      ? await db
          .update(apiTokens)
          .set({ revokedAt: new Date() })
          .where(and(eq(apiTokens.id, id), eq(apiTokens.workspaceId, admin.workspaceId), isNull(apiTokens.revokedAt)))
          .returning({ id: apiTokens.id, name: apiTokens.name })
      : [];
    if (!revoked) return bad("NOT_FOUND", "Clave no encontrada o ya revocada.", 404);
    await recordAudit(admin.email, "api_key.revoked", revoked.id, { name: revoked.name });
    return ok({ id: revoked.id, revoked: true });
  } catch (error) {
    return handleError(error);
  }
}
