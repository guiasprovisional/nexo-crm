import { getContact, updateContact, recordAudit } from "@/lib/repository";
import { deleteContact, findDuplicateContacts } from "@/lib/crm";
import { ContactUpdateSchema } from "@/lib/contracts";
import { isAdminRole, requireAgent } from "@/lib/auth";
import { ok, bad, body, handleError } from "../../_lib/http";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Ctx) {
  try {
    await requireAgent(req);
    const { id } = await params;
    const contact = await getContact(id);
    if (!contact) return bad("NOT_FOUND", "Contacto no encontrado.", 404);
    return ok(contact);
  } catch (error) {
    return handleError(error);
  }
}

export async function PATCH(req: Request, { params }: Ctx) {
  try {
    const agent = await requireAgent(req);
    const { id } = await params;
    const current = await getContact(id);
    if (!current) return bad("NOT_FOUND", "Contacto no encontrado.", 404);
    const parsed = ContactUpdateSchema.safeParse(await body(req));
    if (!parsed.success) {
      return bad("INVALID_CONTACT", "Revisa los datos del contacto.", 400, parsed.error.flatten());
    }

    const patch = parsed.data;
    const normalized = {
      ...patch,
      ...(patch.email !== undefined ? { email: patch.email || null } : {}),
      ...(patch.externalId !== undefined ? {} : {}),
    };
    const { externalId: _externalId, ...updatable } = normalized;
    await updateContact(id, updatable);

    const duplicates = await findDuplicateContacts({
      email: updatable.email !== undefined ? updatable.email : current.email,
      phone: updatable.phone ?? current.phone,
      displayName: updatable.displayName ?? current.displayName,
      excludeId: id,
    });
    await recordAudit(agent.email, "contact.updated", id, { fields: Object.keys(updatable) });
    return ok({ contact: await getContact(id), possibleDuplicates: duplicates.map((item) => item.id) });
  } catch (error) {
    return handleError(error);
  }
}

export async function DELETE(req: Request, { params }: Ctx) {
  try {
    const agent = await requireAgent(req);
    if (!isAdminRole(agent.role)) {
      return bad("FORBIDDEN", "Solo un propietario o administrador puede eliminar contactos.", 403);
    }
    const { id } = await params;
    const removed = await deleteContact(id);
    if (!removed) return bad("NOT_FOUND", "Contacto no encontrado.", 404);
    await recordAudit(agent.email, "contact.deleted", id, {});
    return ok({ id, deleted: true });
  } catch (error) {
    return handleError(error);
  }
}
