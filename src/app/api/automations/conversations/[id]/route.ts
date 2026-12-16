import { z } from "zod";
import { env } from "@/lib/env";
import { getConversation } from "@/lib/repository";
import { ok, bad, handleError, requireBearerToken } from "../../../_lib/http";

export const dynamic = "force-dynamic";

/**
 * Estado de una conversación para que n8n decida si debe actuar. Devuelve solo
 * campos de control: ni contacto, ni mensajes, ni identificadores de canal.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const denied = requireBearerToken(req, env.N8N_WEBHOOK_TOKEN, "INVALID_N8N_TOKEN");
    if (denied) return denied;

    const { id } = await params;
    const conversation = z.string().uuid().safeParse(id).success ? await getConversation(id) : null;
    if (!conversation) return bad("NOT_FOUND", "Conversación no encontrada.", 404);

    const { automationMode, status, priority, labels } = conversation;
    return ok({ automationMode, status, priority, labels });
  } catch (error) {
    return handleError(error);
  }
}
