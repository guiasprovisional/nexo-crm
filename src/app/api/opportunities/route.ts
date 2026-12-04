import { OpportunityCreateSchema } from "@/lib/contracts";
import { createOpportunity, listOpportunities } from "@/lib/crm";
import { requireAgent } from "@/lib/auth";
import { ok, bad, body, handleError } from "../_lib/http";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    await requireAgent(req);
    return ok(await listOpportunities());
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(req: Request) {
  try {
    await requireAgent(req);
    const parsed = OpportunityCreateSchema.safeParse(await body(req));
    if (!parsed.success) {
      return bad("INVALID_OPPORTUNITY", "Revisa los datos de la oportunidad.", 400, parsed.error.flatten());
    }
    try {
      return ok(await createOpportunity(parsed.data), 201);
    } catch (error) {
      if (error instanceof Error && error.message === "CONTACT_NOT_FOUND") {
        return bad("CONTACT_NOT_FOUND", "El contacto no existe.", 404);
      }
      throw error;
    }
  } catch (error) {
    return handleError(error);
  }
}
