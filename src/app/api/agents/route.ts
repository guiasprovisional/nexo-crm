import { listAgents } from "@/lib/crm";
import { requireAgent } from "@/lib/auth";
import { ok, handleError } from "../_lib/http";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    await requireAgent(req);
    return ok(await listAgents());
  } catch (error) {
    return handleError(error);
  }
}
