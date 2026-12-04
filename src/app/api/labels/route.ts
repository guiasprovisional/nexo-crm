import { createLabel, listLabels } from "@/lib/crm";
import { LabelCreateSchema } from "@/lib/contracts";
import { requireAgent } from "@/lib/auth";
import { ok, bad, body, handleError } from "../_lib/http";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    await requireAgent(req);
    return ok(await listLabels());
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(req: Request) {
  try {
    await requireAgent(req);
    const parsed = LabelCreateSchema.safeParse(await body(req));
    if (!parsed.success) return bad("INVALID_LABEL", "Nombre de etiqueta inválido.", 400, parsed.error.flatten());
    return ok(await createLabel(parsed.data), 201);
  } catch (error) {
    return handleError(error);
  }
}
