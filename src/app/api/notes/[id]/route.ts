import { deleteNote } from "@/lib/crm";
import { requireAgent } from "@/lib/auth";
import { ok, bad, handleError } from "../../_lib/http";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function DELETE(req: Request, { params }: Ctx) {
  try {
    await requireAgent(req);
    const { id } = await params;
    if (!(await deleteNote(id))) return bad("NOT_FOUND", "Nota no encontrada.", 404);
    return ok({ id, deleted: true });
  } catch (error) {
    return handleError(error);
  }
}
