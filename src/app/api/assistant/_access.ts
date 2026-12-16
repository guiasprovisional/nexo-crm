import type { Agent } from "@/db/schema";
import { isAdminRole, requireAgent } from "@/lib/auth";
import { bad, handleError } from "../_lib/http";

export function canEditAssistant(agent: Agent): boolean {
  return isAdminRole(agent.role);
}

/** Sesión o clave de API de administración. El API_ACCESS_TOKEN de solo lectura no sirve. */
export async function requireMember(req: Request, write = false): Promise<{ agent: Agent } | { denied: Response }> {
  try {
    const agent = await requireAgent(req);
    if (agent.role === "api") return { denied: bad("UNAUTHORIZED", "Inicia sesión para continuar.", 401) };
    if (write && !canEditAssistant(agent)) {
      return { denied: bad("FORBIDDEN", "Solo el propietario o un administrador pueden hacer cambios.", 403) };
    }
    return { agent };
  } catch (error) {
    return { denied: handleError(error) };
  }
}
