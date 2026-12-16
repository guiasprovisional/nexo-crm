import { eq } from "drizzle-orm";
import { events } from "@/db/schema";
import { db } from "@/lib/db";
import { getChannelConfig } from "@/lib/repository";
import { getWorkspaceId } from "@/lib/channels/support";
import { getInboundAdapter, handleTelegramCallback, handleTelegramText } from "@/lib/channels";
import { dispatchNow } from "@/lib/dispatcher";
import { ingestCanonicalMessage } from "@/lib/repository";
import { ok, bad, handleError } from "../../_lib/http";

export const dynamic = "force-dynamic";

/** Bot API llama a este endpoint. El secreto se configura con setWebhook. */
export async function POST(req: Request) {
  let claimedKey = "";
  try {
    const channel = await getChannelConfig("telegram");
    if (!channel) return bad("CHANNEL_NOT_CONFIGURED", "Telegram no está configurado.", 503);

    const adapter = getInboundAdapter("telegram");
    if (!(await adapter.verify(req, channel.config))) {
      return bad("INVALID_SIGNATURE", "Firma de Telegram inválida.", 401);
    }

    const payload = (await req.json()) as Record<string, unknown>;
    const updateId = String(payload.update_id ?? "").trim();

    // Dedupe por update_id: Telegram reintenta el mismo update si no respondemos.
    if (updateId) {
      const [inserted] = await db
        .insert(events)
        .values({
          workspaceId: await getWorkspaceId(),
          type: "telegram.update",
          aggregateType: "update",
          aggregateId: updateId,
          source: "telegram",
          payload: { updateId },
          dedupeKey: `telegram:update:${updateId}`,
        })
        .onConflictDoNothing()
        .returning({ id: events.id });
      if (!inserted) return ok({ duplicate: true });
      claimedKey = `telegram:update:${updateId}`;
    }

    if (payload.callback_query) {
      await handleTelegramCallback(payload.callback_query as Record<string, unknown>);
      await dispatchNow();
      return ok({ handled: "callback_query" });
    }

    const rawMessage = payload.message as Record<string, unknown> | undefined;
    if (rawMessage && (await handleTelegramText(rawMessage))) {
      await dispatchNow();
      return ok({ handled: "edited_approval" });
    }

    const messages = await adapter.parse(req, channel.config);
    for (const message of messages) {
      await ingestCanonicalMessage(message);
    }
    // Avisa a n8n al momento, sin esperar al cron diario.
    await dispatchNow();
    return ok({ ingested: messages.length });
  } catch (error) {
    // Sin esto el reintento de Telegram contaría como duplicado y el mensaje se perdería.
    if (claimedKey) {
      try {
        await db.delete(events).where(eq(events.dedupeKey, claimedKey));
      } catch {
        // Se responde con el error original.
      }
    }
    return handleError(error);
  }
}

export async function GET() {
  return ok({ endpoint: "telegram", status: "ready" });
}
