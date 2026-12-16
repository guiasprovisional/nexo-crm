import { z } from "zod";
import { aiEnabled } from "@/lib/env";
import { AiError, budgetExceeded, summarizeConversation } from "@/lib/ai-copilot";
import { recordAudit } from "@/lib/repository";
import { bad, body, handleError, ok, rateLimit, requireSession } from "../../_lib/http";

export const dynamic = "force-dynamic";
// La cadena de modelos gratuitos puede tardar hasta ~50 s.
export const maxDuration = 60;

const SummarizeSchema = z.object({
  conversationId: z.string().uuid(),
});

export async function POST(req: Request) {
  try {
    const denied = await requireSession(req);
    if (denied) return denied;
    const limited = rateLimit(req, "ai-summarize", 10, 60_000);
    if (limited) return limited;
    if (!aiEnabled) return bad("AI_NOT_CONFIGURED", "La IA no está configurada.", 503);

    const parsed = SummarizeSchema.safeParse(await body(req));
    if (!parsed.success) {
      return bad("VALIDATION_ERROR", "Datos inválidos.", 400, parsed.error.flatten());
    }
    const { conversationId } = parsed.data;

    if (await budgetExceeded()) {
      return bad("AI_BUDGET", "El presupuesto mensual de IA se agotó.", 503);
    }

    const result = await summarizeConversation(conversationId);
    try {
      await recordAudit("ai-copilot", "ai.summarize", conversationId, { model: result.model });
    } catch {
      // Auditoría ligera: nunca bloquea la respuesta.
    }
    return ok(result);
  } catch (error) {
    if (error instanceof AiError) return bad(error.code, error.message, error.status);
    return handleError(error);
  }
}
