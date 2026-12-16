import { createHash, randomUUID } from "node:crypto";
import { getTableName } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const h = vi.hoisted(() => {
  process.env.JWT_SECRET = "secreto-jwt-solo-para-pruebas";
  return {
    keys: [] as Record<string, unknown>[],
    audits: [] as Record<string, unknown>[],
    agent: {} as Record<string, unknown>,
    recordAudit: vi.fn(),
    createNote: vi.fn(),
    getApproval: vi.fn(),
    decideApproval: vi.fn(),
    listAuditLogs: vi.fn(),
  };
});

// "Base de datos" en memoria para `apiToken`, `auditLog` y el agente de la sesión.
vi.mock("@/lib/db", () => {
  const params = (condition: unknown) => new PgDialect().sqlToQuery(condition as never).params;
  const chain = (rows: () => unknown[]) => {
    const query: Record<string, unknown> = {};
    for (const name of ["from", "where", "limit", "orderBy", "returning"]) query[name] = () => query;
    query.then = (resolve: (value: unknown[]) => unknown) => Promise.resolve(rows()).then(resolve);
    return query;
  };
  return {
    db: {
      select: () => ({
        from: (table: never) => chain(() => (getTableName(table) === "agent" ? [h.agent] : h.keys)),
      }),
      insert: (table: never) => ({
        values: (value: Row) => {
          if (getTableName(table) !== "apiToken") {
            h.audits.push(value);
            return Promise.resolve();
          }
          const row = { id: randomUUID(), createdAt: new Date(), lastUsedAt: null, revokedAt: null, ...value };
          h.keys.push(row);
          return chain(() => [{ id: row.id, name: value.name, createdAt: row.createdAt }]);
        },
      }),
      update: () => ({
        set: (changes: Row) => ({
          where: (condition: unknown) => {
            const [first, second] = params(condition);
            return chain(() => {
              const match = h.keys.filter(
                (key) =>
                  !key.revokedAt &&
                  ("lastUsedAt" in changes ? key.tokenHash === first : key.id === first && key.workspaceId === second),
              );
              match.forEach((key) => Object.assign(key, changes));
              return match;
            });
          },
        }),
      }),
    },
  };
});

vi.mock("@/lib/repository", () => ({
  recordAudit: h.recordAudit,
  getApproval: h.getApproval,
  decideApproval: h.decideApproval,
  listAuditLogs: h.listAuditLogs,
  createOutboundMessage: vi.fn(),
}));
vi.mock("@/lib/crm", () => ({ createNote: h.createNote, listNotes: vi.fn(), getAutomationMode: vi.fn() }));

import { requireAdmin, requireSession } from "@/app/api/_lib/http";
import { GET as listKeys, POST as createKey } from "@/app/api/api-keys/route";
import { DELETE as revokeKey } from "@/app/api/api-keys/[id]/route";
import { POST as approve } from "@/app/api/approvals/[id]/approve/route";
import { GET as readAudit } from "@/app/api/audit/route";
import { POST as addNote } from "@/app/api/contacts/[id]/notes/route";
import { requireAgent, signToken } from "@/lib/auth";

const workspaceId = randomUUID();
const resourceId = randomUUID();
const params = (id: string = resourceId) => ({ params: Promise.resolve({ id }) });
let ip = 0;

/** Petición de servidor a servidor: sin cookie ni Origin. */
function withKey(key: string, method = "GET", payload?: unknown, path = "/api/x", from = `10.0.0.${ip}`) {
  return new Request(`http://localhost${path}`, {
    method,
    headers: { authorization: `Bearer ${key}`, "x-forwarded-for": from },
    body: payload ? JSON.stringify(payload) : undefined,
  });
}

async function withSession(role: string, method = "GET", payload?: unknown) {
  h.agent = { id: randomUUID(), workspaceId, email: `${role}@example.com`, role, active: true };
  return new Request("http://localhost/api/api-keys", {
    method,
    headers: { cookie: `nexo_token=${await signToken(h.agent.id as string)}` },
    body: payload ? JSON.stringify(payload) : undefined,
  });
}

async function newKey(name = "n8n"): Promise<{ id: string; key: string }> {
  const response = await createKey(await withSession("owner", "POST", { name }));
  expect(response.status).toBe(201);
  return (await response.json()).data;
}

beforeEach(() => {
  vi.resetAllMocks();
  h.keys.length = 0;
  h.audits.length = 0;
  ip += 1;
});

describe("gestión de claves", () => {
  it("crea la clave con el formato pedido y guarda solo su SHA-256", async () => {
    const { key } = await newKey();
    expect(key).toMatch(/^nexo_[A-Za-z0-9_-]{43}$/);
    expect(h.keys[0].tokenHash).toBe(createHash("sha256").update(key).digest("hex"));
    expect(JSON.stringify(h.keys)).not.toContain(key);
    expect(h.recordAudit).toHaveBeenCalledWith("owner@example.com", "api_key.created", h.keys[0].id, { name: "n8n" });
  });

  it("la lista no devuelve la clave", async () => {
    const { key } = await newKey();
    const response = await listKeys(await withSession("admin"));
    expect(response.status).toBe(200);
    expect(await response.text()).not.toContain(key);
  });

  it("un agente sin rol de administración no puede crear", async () => {
    const response = await createKey(await withSession("agent", "POST", { name: "x" }));
    expect(response.status).toBe(403);
    expect(h.keys).toHaveLength(0);
  });

  it("una clave no puede listar, crear ni revocar claves", async () => {
    const { id, key } = await newKey();
    expect((await listKeys(withKey(key))).status).toBe(401);
    expect((await createKey(withKey(key, "POST", { name: "otra" }))).status).toBe(401);
    expect((await revokeKey(withKey(key, "DELETE"), params(id))).status).toBe(401);
    expect(h.keys).toHaveLength(1);
    expect(h.keys[0].revokedAt).toBeNull();
  });
});

describe("uso de una clave", () => {
  it("actúa como admin, nunca owner, y actualiza lastUsedAt", async () => {
    const { key } = await newKey();
    const actor = await requireAgent(withKey(key));
    expect(actor).toMatchObject({ role: "admin", workspaceId, displayName: "n8n", id: null });
    expect(actor.email).toContain("api-key:n8n");
    expect(h.keys[0].lastUsedAt).toBeInstanceOf(Date);
    expect(await requireSession(withKey(key))).toBeNull();
    expect(await requireAdmin(withKey(key))).toBeNull();
    h.listAuditLogs.mockResolvedValue([]);
    expect((await readAudit(withKey(key))).status).toBe(200);
  });

  it("escribe sin romper las claves foráneas de agente y deja rastro con su nombre", async () => {
    const { key } = await newKey();
    h.createNote.mockResolvedValue({});
    const note = await addNote(withKey(key, "POST", { body: "hola" }, "/api/contacts/1/notes"), params());
    expect(note.status).toBe(201);
    expect(h.createNote).toHaveBeenCalledWith({ contactId: resourceId, authorAgentId: null, body: "hola" });
    expect(h.audits[0]).toMatchObject({ action: "api_key.request", resourceId: "/api/contacts/1/notes" });
    expect(h.audits[0].actor).toContain("api-key:n8n");

    h.getApproval.mockResolvedValue({ status: "pending", expiresAt: new Date(Date.now() + 60_000), proposalText: "ok" });
    h.decideApproval.mockResolvedValue(true);
    expect((await approve(withKey(key, "POST", {}), params())).status).toBe(200);
    expect(h.decideApproval).toHaveBeenCalledWith(resourceId, expect.objectContaining({ approverAgentId: null }));
    expect(h.recordAudit).toHaveBeenLastCalledWith(
      expect.stringContaining("api-key:n8n"),
      "approve",
      resourceId,
      expect.anything(),
    );
  });

  it("revocada deja de funcionar con 401", async () => {
    const { id, key } = await newKey();
    expect((await revokeKey(await withSession("owner", "DELETE"), params(id))).status).toBe(200);
    await expect(requireAgent(withKey(key))).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect((await requireSession(withKey(key)))?.status).toBe(401);
    expect((await revokeKey(await withSession("owner", "DELETE"), params(id))).status).toBe(404);
  });

  it("una clave desconocida recibe 401", async () => {
    await newKey();
    const wrong = `nexo_${"a".repeat(43)}`;
    expect((await requireSession(withKey(wrong)))?.status).toBe(401);
    expect((await requireAdmin(withKey(wrong)))?.status).toBe(401);
    await expect(requireAgent(withKey(wrong))).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("limita las solicitudes por IP con 429", async () => {
    const { key } = await newKey();
    for (let i = 0; i < 120; i += 1) await requireSession(withKey(key, "GET", undefined, "/api/x", "10.9.9.9"));
    expect((await requireSession(withKey(key, "GET", undefined, "/api/x", "10.9.9.9")))?.status).toBe(429);
  });
});
