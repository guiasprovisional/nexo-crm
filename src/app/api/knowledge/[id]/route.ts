import { z } from "zod";
import { deleteKnowledge, KnowledgeInputSchema, updateKnowledge } from "@/lib/assistant-settings";
import { recordAudit } from "@/lib/repository";
import { bad, body, handleError, ok } from "../../_lib/http";
import { requireMember } from "../../assistant/_access";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

const IdSchema = z.string().uuid();
const notFound = () => bad("NOT_FOUND", "Entrada no encontrada.", 404);

async function audit(actor: string, action: string, id: string): Promise<void> {
  try {
    await recordAudit(actor, action, id, {});
  } catch {
    // Auditoría ligera: nunca bloquea la respuesta.
  }
}

export async function PATCH(req: Request, { params }: Ctx) {
  try {
    const access = await requireMember(req, true);
    if ("denied" in access) return access.denied;
    const { id } = await params;
    if (!IdSchema.safeParse(id).success) return notFound();
    const parsed = KnowledgeInputSchema.safeParse(await body(req));
    if (!parsed.success) {
      return bad("VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Datos inválidos.", 400);
    }
    const entry = await updateKnowledge(access.agent.workspaceId, id, parsed.data);
    if (!entry) return notFound();
    await audit(access.agent.email, "knowledge.updated", id);
    return ok(entry);
  } catch (error) {
    return handleError(error);
  }
}

export async function DELETE(req: Request, { params }: Ctx) {
  try {
    const access = await requireMember(req, true);
    if ("denied" in access) return access.denied;
    const { id } = await params;
    if (!IdSchema.safeParse(id).success) return notFound();
    if (!(await deleteKnowledge(access.agent.workspaceId, id))) return notFound();
    await audit(access.agent.email, "knowledge.deleted", id);
    return ok({ id, deleted: true });
  } catch (error) {
    return handleError(error);
  }
}
