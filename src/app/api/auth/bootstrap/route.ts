import { seed } from "@/db/seed";
import { ok, bad, handleError, requireBearerToken } from "../../_lib/http";
import { env, assertProductionSecrets } from "@/lib/env";

export const dynamic = "force-dynamic";

/** Arranque inicial: crea workspace, agente owner y canal web. Idempotente. */
export async function POST(req: Request) {
  try {
    // En producción solo puede llamarlo quien conoce CRON_SECRET: sembrar la BD
    // es una operación administrativa, no un endpoint público.
    if (env.NODE_ENV === "production") {
      const denied = requireBearerToken(req, env.CRON_SECRET, "FORBIDDEN");
      if (denied) return denied;
      if (!env.CRON_SECRET || env.CRON_SECRET === "dev-cron-secret") {
        return bad("INSECURE_CONFIG", "Configura CRON_SECRET antes de desplegar.", 503);
      }
    }
    assertProductionSecrets();
    await seed();
    return ok({ bootstrapped: true });
  } catch (error) {
    return handleError(error);
  }
}
