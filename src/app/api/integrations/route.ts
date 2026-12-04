import { listIntegrations } from "@/lib/crm";
import { env } from "@/lib/env";
import { requireAgent } from "@/lib/auth";
import { ok, handleError } from "../_lib/http";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    await requireAgent(req);
    const integrations = await listIntegrations(env.APP_URL);
    return ok({
      integrations,
      webhookSecretConfigured: Boolean(env.OUTBOUND_WEBHOOK_SECRET),
      apiTokenConfigured: Boolean(env.API_ACCESS_TOKEN),
      n8nTokenConfigured: Boolean(env.N8N_WEBHOOK_TOKEN),
    });
  } catch (error) {
    return handleError(error);
  }
}
