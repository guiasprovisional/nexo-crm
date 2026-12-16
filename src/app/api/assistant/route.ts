import { AssistantSettingsSchema, getAssistantSettings, saveAssistantSettings } from "@/lib/assistant-settings";
import { recordAudit } from "@/lib/repository";
import { bad, body, handleError, ok } from "../_lib/http";
import { canEditAssistant, requireMember } from "./_access";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const access = await requireMember(req);
    if ("denied" in access) return access.denied;
    const settings = await getAssistantSettings(access.agent.workspaceId);
    return ok({ ...settings, canEdit: canEditAssistant(access.agent) });
  } catch (error) {
    return handleError(error);
  }
}

export async function PUT(req: Request) {
  try {
    const access = await requireMember(req, true);
    if ("denied" in access) return access.denied;
    const parsed = AssistantSettingsSchema.safeParse(await body(req));
    if (!parsed.success) {
      return bad("VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Datos inválidos.", 400);
    }
    const settings = await saveAssistantSettings(access.agent.workspaceId, parsed.data);
    try {
      await recordAudit(access.agent.email, "assistant.updated", access.agent.workspaceId, {});
    } catch {
      // Auditoría ligera: nunca bloquea la respuesta.
    }
    return ok({ ...settings, canEdit: true });
  } catch (error) {
    return handleError(error);
  }
}
