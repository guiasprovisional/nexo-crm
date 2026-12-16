import { createKnowledge, KnowledgeInputSchema, listKnowledge } from "@/lib/assistant-settings";
import { recordAudit } from "@/lib/repository";
import { bad, body, handleError, ok } from "../_lib/http";
import { canEditAssistant, requireMember } from "../assistant/_access";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const access = await requireMember(req);
    if ("denied" in access) return access.denied;
    const entries = await listKnowledge(access.agent.workspaceId);
    return ok({ entries, canEdit: canEditAssistant(access.agent) });
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(req: Request) {
  try {
    const access = await requireMember(req, true);
    if ("denied" in access) return access.denied;
    const parsed = KnowledgeInputSchema.safeParse(await body(req));
    if (!parsed.success) {
      return bad("VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Datos inválidos.", 400);
    }
    const entry = await createKnowledge(access.agent.workspaceId, parsed.data);
    try {
      await recordAudit(access.agent.email, "knowledge.created", entry.id, {});
    } catch {
      // Auditoría ligera: nunca bloquea la respuesta.
    }
    return ok(entry, 201);
  } catch (error) {
    return handleError(error);
  }
}
