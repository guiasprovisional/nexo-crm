import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { approvals } from "@/db/schema";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { getAutomationMode, recordIntegrationEvent } from "@/lib/crm";
import { createApproval, getConversation } from "@/lib/repository";
import { N8nReplySchema } from "@/lib/contracts";
import { ok, bad, body, handleError, requireBearerToken } from "../../_lib/http";

export const dynamic = "force-dynamic";

/**
 * n8n devuelve una propuesta al CRM. Nunca se envía directamente: se crea una
 * aprobación pendiente y un humano decide en la bandeja o en Telegram.
 * Respeta el modo humano aunque n8n ya hubiera empezado a procesar.
 */
export async function POST(req: Request) {
  try {
    const denied = requireBearerToken(req, env.N8N_WEBHOOK_TOKEN, "INVALID_N8N_TOKEN");
    if (denied) return denied;

    const parsed = N8nReplySchema.safeParse(await body(req));
    if (!parsed.success) {
      return bad("INVALID_REPLY", "Cuerpo de respuesta inválido.", 400, parsed.error.flatten());
    }
    const { conversationId, text, dedupeKey } = parsed.data;

    const conversation = await getConversation(conversationId);
    if (!conversation) return bad("NOT_FOUND", "Conversación no encontrada.", 404);

    const mode = await getAutomationMode(conversationId);
    if (mode === "human") {
      return bad("HUMAN_MODE", "La conversación está en modo humano; n8n no puede proponer respuestas.", 409);
    }

    const key = dedupeKey ?? createHash("sha256").update(`${conversationId}:${text}`).digest("hex");
    const tokenHash = createHash("sha256").update(`n8n:${key}`).digest("hex");
    const [existing] = await db
      .select({ id: approvals.id })
      .from(approvals)
      .where(eq(approvals.callbackTokenHash, tokenHash))
      .limit(1);
    if (existing) return ok({ approvalId: existing.id, duplicate: true }, 200);

    const approvalId = await createApproval({
      actionType: "n8n_reply",
      resourceId: conversationId,
      proposedText: text,
      expiresAt: new Date(Date.now() + 30 * 60_000),
      callbackTokenHash: tokenHash,
      channelId: conversation.channelId,
    });

    await recordIntegrationEvent({
      type: "integration.reply_received",
      aggregateType: "approval",
      aggregateId: approvalId,
      payload: { conversationId, channel: conversation.channel, source: "n8n" },
      dedupeKey: `n8n:reply:${key}`,
    });

    return ok({ approvalId, conversationId, status: "pending", requiresHumanApproval: true }, 201);
  } catch (error) {
    return handleError(error);
  }
}
