import { CanonicalMessageSchema, CHANNEL_META } from "@/lib/contracts";
import { getChannelConfig, ingestCanonicalMessage, resolveWebContactExternalId } from "@/lib/repository";
import { dispatchNow } from "@/lib/dispatcher";
import { ok, bad, handleError, rateLimit } from "../../_lib/http";

export const dynamic = "force-dynamic";

/** Endpoint público del widget: solo acepta el canal web y valida origen. */
export async function POST(req: Request) {
  try {
    const limited = rateLimit(req, "widget", 60, 60_000);
    if (limited) return limited;
    const input = await req.json().catch(() => null);
    if (!input || typeof input !== "object") return bad("INVALID_BODY", "JSON inválido.", 400);

    const channel = await getChannelConfig("web");
    const allowed = String(channel?.config.allowedOrigins ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const origin = req.headers.get("origin");
    if (allowed.length > 0 && (!origin || !allowed.includes(origin))) {
      return bad("ORIGIN_NOT_ALLOWED", "Este dominio no está autorizado para el chat.", 403);
    }

    const visitorId = String(input.visitorId ?? "").trim();
    const clientMessageId = String(input.clientMessageId ?? "").trim();
    if (clientMessageId.length > 128) {
      return bad("INVALID_MESSAGE_ID", "El identificador del mensaje es demasiado largo.", 400);
    }

    const parsed = CanonicalMessageSchema.parse({
      // Con id de visitante y de mensaje, un reintento produce la misma clave y no se duplica.
      externalId:
        visitorId && clientMessageId ? `web:${visitorId}:${clientMessageId}` : `web:${crypto.randomUUID()}`,
      channel: "web",
      channelId: channel?.id,
      direction: "inbound",
      contact: {
        externalId: await resolveWebContactExternalId(visitorId || crypto.randomUUID()),
        displayName: input.name ? String(input.name) : undefined,
        email: input.email ? String(input.email) : undefined,
      },
      text: String(input.text ?? ""),
      metadata: { source: "widget", page: input.page ?? null, userAgent: req.headers.get("user-agent") ?? null },
    });

    const result = await ingestCanonicalMessage(parsed);
    await dispatchNow();
    return ok({ ...result, widgetTitle: String(channel?.config.widgetTitle ?? CHANNEL_META.web.fields[1]?.placeholder ?? "Nexo") }, 202);
  } catch (error) {
    return handleError(error);
  }
}
