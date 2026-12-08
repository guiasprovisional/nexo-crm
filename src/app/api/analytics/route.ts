import { getAnalytics } from "@/lib/analytics";
import { ok, handleError, requireSession } from "../_lib/http";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const denied = await requireSession(req);
    if (denied) return denied;
    const days = Number(new URL(req.url).searchParams.get("days") ?? 14);
    return ok(await getAnalytics(Number.isFinite(days) ? days : 14));
  } catch (error) {
    return handleError(error);
  }
}
