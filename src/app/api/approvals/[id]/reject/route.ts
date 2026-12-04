import { getApproval, decideApproval, recordAudit } from "@/lib/repository";
import { requireAgent } from "@/lib/auth";
import { ok, bad, handleError } from "../../../_lib/http";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const agent = await requireAgent(req);
    const { id } = await params;
    const approval = await getApproval(id);
    if (!approval) return bad("NOT_FOUND", "Aprobación no encontrada.", 404);
    const decided = await decideApproval(id, { status: "rejected", approverAgentId: agent.id });
    if (!decided) return bad("ALREADY_DECIDED", "Esta propuesta ya fue decidida.", 409);
    await recordAudit(agent.email, "reject", id, {});
    return ok({ id, status: "rejected" });
  } catch (error) {
    return handleError(error);
  }
}
