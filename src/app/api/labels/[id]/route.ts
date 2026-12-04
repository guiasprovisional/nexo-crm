import { deleteLabel, updateLabel } from "@/lib/crm";
import { requireAgent } from "@/lib/auth";
import { ok, bad, body, handleError } from "../../_lib/http";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Ctx) {
  try {
    await requireAgent(req);
    const { id } = await params;
    const input = await body<{ name?: string; color?: string }>(req);
    const patch: { name?: string; color?: string } = {};
    if (typeof input.name === "string" && input.name.trim()) patch.name = input.name.trim().slice(0, 60);
    if (typeof input.color === "string" && /^#[0-9a-fA-F]{6}$/.test(input.color)) patch.color = input.color;
    if (Object.keys(patch).length === 0) return bad("INVALID_LABEL", "No hay cambios válidos.", 400);
    const updated = await updateLabel(id, patch);
    if (!updated) return bad("NOT_FOUND", "Etiqueta no encontrada.", 404);
    return ok(updated);
  } catch (error) {
    return handleError(error);
  }
}

export async function DELETE(req: Request, { params }: Ctx) {
  try {
    await requireAgent(req);
    const { id } = await params;
    if (!(await deleteLabel(id))) return bad("NOT_FOUND", "Etiqueta no encontrada.", 404);
    return ok({ id, deleted: true });
  } catch (error) {
    return handleError(error);
  }
}
