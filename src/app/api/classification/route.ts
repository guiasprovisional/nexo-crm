import { getClassificationCounts } from "@/lib/repository";
import { ok, handleError, requireSession } from "../_lib/http";

export const dynamic = "force-dynamic";

/** Cuántas conversaciones clasificó la IA y cuántas solo las reglas. */
export async function GET(req: Request) {
  try {
    const denied = await requireSession(req);
    if (denied) return denied;
    return ok(await getClassificationCounts());
  } catch (error) {
    return handleError(error);
  }
}
