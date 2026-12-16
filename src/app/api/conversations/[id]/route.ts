import { getConversation, getConversationMessages, updateConversation, recordAudit } from "@/lib/repository";
import { ConversationPatchSchema } from "@/lib/contracts";
import { stopAutomatedReplies } from "@/lib/dispatcher";
import { requireAgent } from "@/lib/auth";
import { ok, bad, body, handleError } from "../../_lib/http";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Ctx) {
  try {
    const agent = await requireAgent(req);
    const { id } = await params;
    const conversation = await getConversation(id);
    if (!conversation) return bad("NOT_FOUND", "Conversación no encontrada.", 404);
    return ok({ conversation, messages: await getConversationMessages(id), actor: { id: agent.id, name: agent.displayName } });
  } catch (error) {
    return handleError(error);
  }
}

export async function PATCH(req: Request, { params }: Ctx) {
  try {
    const agent = await requireAgent(req);
    const { id } = await params;
    const parsed = ConversationPatchSchema.safeParse(await body(req));
    if (!parsed.success) {
      return bad("INVALID_PATCH", "Datos de conversación inválidos.", 400, parsed.error.flatten());
    }

    const before = await getConversation(id);
    if (!before) return bad("NOT_FOUND", "Conversación no encontrada.", 404);
    const updated = await updateConversation(id, parsed.data);
    if (!updated) return bad("NOT_FOUND", "Conversación no encontrada.", 404);

    await recordAudit(agent.email, "conversation.updated", id, {
      before: { status: before.status, priority: before.priority, automationMode: before.automationMode },
      patch: parsed.data,
    });
    // CRM 3.0: auditoría específica cuando cambia el modo de automatización.
    if (parsed.data.automationMode !== undefined && parsed.data.automationMode !== before.automationMode) {
      await recordAudit(agent.email, "conversation.automation_mode", id, {
        from: before.automationMode,
        to: parsed.data.automationMode,
      });
    }
    // Al tomar el control, y también al reactivar la IA (la ingesta pasa a humano
    // sin limpiar), no deben quedar respuestas automáticas viejas.
    const mode = parsed.data.automationMode;
    if (mode === "human" || (mode === "automatic" && before.automationMode === "human")) {
      await stopAutomatedReplies(id, agent.email);
    }
    return ok(await getConversation(id));
  } catch (error) {
    return handleError(error);
  }
}
