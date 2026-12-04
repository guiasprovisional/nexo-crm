import { ContactCreateSchema } from "@/lib/contracts";
import { createContact, findDuplicateContacts, listContactsFiltered } from "@/lib/crm";
import { requireAgent } from "@/lib/auth";
import { ok, bad, body, handleError } from "../_lib/http";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    await requireAgent(req);
    const url = new URL(req.url);
    const limit = Number(url.searchParams.get("limit") ?? 200);
    const contacts = await listContactsFiltered({
      search: url.searchParams.get("search") ?? undefined,
      stage: url.searchParams.get("stage") ?? undefined,
      limit: Number.isFinite(limit) ? limit : 200,
    });
    return ok(contacts);
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(req: Request) {
  try {
    await requireAgent(req);
    const parsed = ContactCreateSchema.safeParse(await body(req));
    if (!parsed.success) {
      return bad("INVALID_CONTACT", "Revisa los datos del contacto.", 400, parsed.error.flatten());
    }
    const input = parsed.data;
    const duplicate = await findDuplicateContacts({
      email: input.email,
      phone: input.phone,
      displayName: input.displayName,
    });
    if (duplicate.length > 0) {
      // No bloqueamos la creación: devolvemos advertencia para que el operador decida.
      return ok({ contact: await createContact(input), possibleDuplicates: duplicate.map((item) => item.id) }, 201);
    }
    return ok({ contact: await createContact(input), possibleDuplicates: [] }, 201);
  } catch (error) {
    if (error instanceof Error && error.message === "CONTACT_DUPLICATE") {
      return bad("DUPLICATE_EXTERNAL_ID", "Ya existe un contacto con ese identificador externo.", 409);
    }
    return handleError(error);
  }
}
