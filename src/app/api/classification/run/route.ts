import { classifyPendingConversations } from "@/lib/repository";
import { ok, handleError, rateLimit, requireAdmin } from "../../_lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Clasifica con IA un lote pequeño de conversaciones pendientes (solo propietario o administrador). */
export async function POST(req: Request) {
  try {
    const denied = await requireAdmin(req);
    if (denied) return denied;
    // La cuota diaria gratuita es pequeña: frenamos pulsaciones repetidas.
    const limited = rateLimit(req, "classification", 5, 60_000);
    if (limited) return limited;
    return ok(await classifyPendingConversations());
  } catch (error) {
    return handleError(error);
  }
}
