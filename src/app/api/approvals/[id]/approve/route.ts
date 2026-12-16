import { getApproval, decideApproval, createOutboundMessage, recordAudit } from "@/lib/repository";
import { requireAgent } from "@/lib/auth";
import { dispatchNow } from "@/lib/dispatcher";
import { getAutomationMode } from "@/lib/crm";
import { ok, bad, body, handleError } from "../../../_lib/http";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const agent = await requireAgent(req);
    const { id } = await params;
    const input = await body<{ editedText?: string }>(req);

    const approval = await getApproval(id);
    if (!approval) return bad("NOT_FOUND", "Aprobación no encontrada.", 404);
    if ((await getAutomationMode(approval.conversationId)) === "human") {
      return bad("HUMAN_MODE", "La conversación está en modo humano; no se puede aprobar la respuesta de IA.", 409);
    }
    if (approval.status !== "pending") return bad("ALREADY_DECIDED", "Esta propuesta ya fue decidida.", 409);
    if (new Date(approval.expiresAt).getTime() < Date.now()) {
      await decideApproval(id, { status: "expired", approverAgentId: agent.id });
      return bad("EXPIRED", "La propuesta expiró. Genera una nueva.", 410);
    }

    const finalText = (input.editedText ?? approval.editedText ?? approval.proposalText).trim();
    if (!finalText) return bad("EMPTY_TEXT", "La respuesta aprobada no puede estar vacía.", 400);

    // La guardia atómica de decideApproval decide quién gana; la clave de
    // idempotencia evita dos colas aunque dos peticiones lleguen a la vez.
    const decided = await decideApproval(id, {
      status: "approved",
      approverAgentId: agent.id,
      editedText: finalText,
    });
    if (!decided) return bad("ALREADY_DECIDED", "Esta propuesta ya fue decidida.", 409);

    await createOutboundMessage({
      conversationId: approval.conversationId,
      channelId: approval.channelId,
      recipient: approval.recipient,
      body: finalText,
      authorType: "ai",
      status: "approved",
      aiActionId: approval.aiActionId,
      idempotencyKey: `approval:${id}`,
    });
    await recordAudit(agent.email, "approve", id, { edited: Boolean(input.editedText) });
    await dispatchNow();
    return ok({ id, status: "approved" });
  } catch (error) {
    return handleError(error);
  }
}
