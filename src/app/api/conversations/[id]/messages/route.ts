import { createOutboundMessage, getConversation, recordAudit, updateConversation } from "@/lib/repository";
import { dispatchNow, stopAutomatedReplies } from "@/lib/dispatcher";
import { resolveOutboundRecipient, recordHumanReply } from "@/lib/crm";
import { requireAgent } from "@/lib/auth";
import { CanonicalMessageSchema } from "@/lib/contracts";
import { ok, bad, body, handleError } from "../../../_lib/http";

/**
 * Respuesta de un humano: se guarda en el hilo y se encola para el dispatcher.
 * La IA nunca llega a este endpoint y las notas internas jamás se envían.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const agent = await requireAgent(req);
    const { id } = await params;
    const input = await body<{ text: string }>(req);
    const text = CanonicalMessageSchema.shape.text.parse(input.text ?? "");
    if (!text.trim()) return bad("EMPTY_MESSAGE", "Escribe un mensaje antes de enviar.", 400);

    const conversation = await getConversation(id);
    if (!conversation) return bad("NOT_FOUND", "Conversación no encontrada.", 404);

    // El destinatario es la dirección externa (chat id, visitor id o email),
    // nunca el UUID interno del contacto.
    const recipient = await resolveOutboundRecipient(id);
    if (!recipient) return bad("RECIPIENT_MISSING", "Esta conversación no tiene un destinatario válido.", 422);

    // Responder a mano es tomar el control. Va antes de encolar para que, si algo
    // falla, no quede la respuesta enviada con la IA todavía activa. Solo una
    // persona reactiva la IA (PATCH de la conversación).
    if (conversation.automationMode !== "human") {
      await updateConversation(id, { automationMode: "human" });
      await recordAudit(agent.email, "conversation.automation_mode", id, {
        from: conversation.automationMode,
        to: "human",
        reason: "manual_reply",
      });
    }
    await stopAutomatedReplies(id, agent.email);

    const outbound = await createOutboundMessage({
      conversationId: id,
      channelId: conversation.channelId,
      recipient,
      body: text.trim(),
      authorType: "human",
      status: "approved",
    });

    const message = await recordHumanReply({
      conversationId: id,
      body: text.trim(),
      senderAgentId: agent.id,
      senderName: agent.displayName,
      outboundId: outbound.id,
    });
    await dispatchNow();
    return ok(message, 202);
  } catch (error) {
    return handleError(error);
  }
}
