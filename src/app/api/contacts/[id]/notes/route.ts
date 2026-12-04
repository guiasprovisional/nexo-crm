import { createNote, listNotes } from "@/lib/crm";
import { NoteCreateSchema } from "@/lib/contracts";
import { requireAgent } from "@/lib/auth";
import { ok, bad, body, handleError } from "../../../_lib/http";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Ctx) {
  try {
    await requireAgent(req);
    const { id } = await params;
    return ok(await listNotes(id));
  } catch (error) {
    return handleError(error);
  }
}

/** Nota interna: se guarda en la BD y jamás se envía al contacto. */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const agent = await requireAgent(req);
    const { id } = await params;
    const parsed = NoteCreateSchema.safeParse(await body(req));
    if (!parsed.success) return bad("INVALID_NOTE", "La nota no puede estar vacía.", 400, parsed.error.flatten());
    return ok(await createNote({ contactId: id, authorAgentId: agent.id, body: parsed.data.body }), 201);
  } catch (error) {
    return handleError(error);
  }
}
