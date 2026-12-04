import { deleteOpportunity, updateOpportunity } from "@/lib/crm";
import { OpportunityUpdateSchema } from "@/lib/contracts";
import { requireAgent } from "@/lib/auth";
import { ok, bad, body, handleError } from "../../_lib/http";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Ctx) {
  try {
    await requireAgent(req);
    const { id } = await params;
    const parsed = OpportunityUpdateSchema.safeParse(await body(req));
    if (!parsed.success) {
      return bad("INVALID_OPPORTUNITY", "Datos inválidos.", 400, parsed.error.flatten());
    }
    const updated = await updateOpportunity(id, parsed.data);
    if (!updated) return bad("NOT_FOUND", "Oportunidad no encontrada.", 404);
    return ok(updated);
  } catch (error) {
    return handleError(error);
  }
}

export async function DELETE(req: Request, { params }: Ctx) {
  try {
    await requireAgent(req);
    const { id } = await params;
    if (!(await deleteOpportunity(id))) return bad("NOT_FOUND", "Oportunidad no encontrada.", 404);
    return ok({ id, deleted: true });
  } catch (error) {
    return handleError(error);
  }
}
