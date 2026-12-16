import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DrizzleQueryError } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  process.env.JWT_SECRET = "secreto-jwt-solo-para-pruebas";
  process.env.API_ACCESS_TOKEN = "token-api-de-prueba";
  process.env.N8N_WEBHOOK_TOKEN = "token-n8n-de-prueba";
  return {
    select: vi.fn(),
    insert: vi.fn(),
    upsertChannel: vi.fn(),
    listAuditLogs: vi.fn(),
    getConversation: vi.fn(),
    getApproval: vi.fn(),
    decideApproval: vi.fn(),
    recordAudit: vi.fn(),
    deleteContact: vi.fn(),
  };
});

vi.mock("@/lib/db", () => ({
  db: { select: mocks.select, insert: mocks.insert },
  closeDb: vi.fn(),
  sql: () => ({}),
}));

vi.mock("@/lib/repository", () => ({
  upsertChannel: mocks.upsertChannel,
  listAuditLogs: mocks.listAuditLogs,
  getConversation: mocks.getConversation,
  getApproval: mocks.getApproval,
  decideApproval: mocks.decideApproval,
  recordAudit: mocks.recordAudit,
  createOutboundMessage: vi.fn(),
  getContact: vi.fn(),
  updateContact: vi.fn(),
}));

vi.mock("@/lib/crm", () => ({ deleteContact: mocks.deleteContact, findDuplicateContacts: vi.fn() }));

import { bad, handleError, requireSession } from "@/app/api/_lib/http";
import { POST as approve } from "@/app/api/approvals/[id]/approve/route";
import { GET as readAudit } from "@/app/api/audit/route";
import { GET as readConversationState } from "@/app/api/automations/conversations/[id]/route";
import { PUT as putChannel } from "@/app/api/channels/[type]/route";
import { DELETE as removeContact } from "@/app/api/contacts/[id]/route";
import { requireAgent, signToken } from "@/lib/auth";

function rows(result: unknown[]) {
  const query: Record<string, unknown> = {};
  for (const name of ["from", "where", "orderBy", "limit"]) query[name] = () => query;
  query.then = (resolve: (value: unknown[]) => unknown) => Promise.resolve(result).then(resolve);
  return query;
}

const agentId = randomUUID();
const resourceId = randomUUID();

function storedAgent(role: string, active = true) {
  return { id: agentId, email: `${role}@example.com`, displayName: role, role, active };
}

/** Petición con sesión de un agente que la "BD" devuelve con ese rol. */
async function sessionRequest(role: string, method = "GET", body?: unknown, active = true) {
  mocks.select.mockImplementation(() => rows([storedAgent(role, active)]));
  return new Request("http://localhost/api/x", {
    method,
    headers: { cookie: `nexo_token=${await signToken(agentId)}` },
    body: body ? JSON.stringify(body) : undefined,
  });
}

function bearer(token: string, method = "GET", path = "/api/x", body?: unknown) {
  return new Request(`http://localhost${path}`, {
    method,
    headers: { authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
}

const params = <T>(value: T) => ({ params: Promise.resolve(value) });

beforeEach(() => {
  vi.resetAllMocks();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("sesión", () => {
  it("acepta un agente existente y activo", async () => {
    expect(await requireSession(await sessionRequest("agent"))).toBeNull();
  });

  it("rechaza con 401 un JWT válido de un agente desactivado", async () => {
    const request = await sessionRequest("owner", "GET", undefined, false);
    expect((await requireSession(request))?.status).toBe(401);
    await expect(requireAgent(request)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("rechaza con 401 un JWT válido de un agente borrado", async () => {
    const request = await sessionRequest("owner");
    mocks.select.mockImplementation(() => rows([]));
    expect((await requireSession(request))?.status).toBe(401);
  });

  it("la consulta filtra por el id del token", async () => {
    let condition: unknown;
    const request = await sessionRequest("agent");
    mocks.select.mockImplementation(() => {
      const query = rows([storedAgent("agent")]);
      query.where = (value: unknown) => {
        condition = value;
        return query;
      };
      return query;
    });
    await requireSession(request);
    expect(new PgDialect().sqlToQuery(condition as never).params).toEqual([agentId]);
  });
});

describe("roles", () => {
  const channel = () => params({ type: "web" });
  const config = { config: { widgetTitle: "Hola" } };

  it("un agente no puede cambiar la configuración de un canal", async () => {
    const response = await putChannel(await sessionRequest("agent", "PUT", config), channel());
    expect(response.status).toBe(403);
    expect(mocks.upsertChannel).not.toHaveBeenCalled();
  });

  it.each(["owner", "admin"])("%s sí puede cambiar un canal", async (role) => {
    const response = await putChannel(await sessionRequest(role, "PUT", config), channel());
    expect(response.status).toBe(200);
    expect(mocks.upsertChannel).toHaveBeenCalledWith("web", config.config);
  });

  it("solo owner o admin borran contactos", async () => {
    mocks.deleteContact.mockResolvedValue(true);
    const denied = await removeContact(await sessionRequest("agent", "DELETE"), params({ id: resourceId }));
    expect(denied.status).toBe(403);
    expect(mocks.deleteContact).not.toHaveBeenCalled();

    const allowed = await removeContact(await sessionRequest("admin", "DELETE"), params({ id: resourceId }));
    expect(allowed.status).toBe(200);
    expect(mocks.deleteContact).toHaveBeenCalledWith(resourceId);
  });

  it("solo owner o admin leen la auditoría", async () => {
    mocks.listAuditLogs.mockResolvedValue([]);
    expect((await readAudit(await sessionRequest("agent"))).status).toBe(403);
    expect(mocks.listAuditLogs).not.toHaveBeenCalled();
    expect((await readAudit(await sessionRequest("owner"))).status).toBe(200);
  });
});

describe("token de API", () => {
  const token = "token-api-de-prueba";

  it("lee con una identidad que no es ningún agente ni tiene rol de administración", async () => {
    const principal = await requireAgent(bearer(token));
    expect(principal.role).toBe("api");
    expect(mocks.select).not.toHaveBeenCalled();
  });

  it.each(["POST", "PATCH", "PUT", "DELETE"])("no puede usar %s", async (method) => {
    await expect(requireAgent(bearer(token, method))).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("no puede aprobar propuestas", async () => {
    const request = bearer(token, "POST", `/api/approvals/${resourceId}/approve`, {});
    const response = await approve(request, params({ id: resourceId }));
    expect(response.status).toBe(403);
    expect(mocks.decideApproval).not.toHaveBeenCalled();
  });

  it("no puede borrar contactos ni leer la auditoría", async () => {
    const removal = await removeContact(bearer(token, "DELETE"), params({ id: resourceId }));
    expect(removal.status).toBe(403);
    expect((await readAudit(bearer(token))).status).toBe(401);
    expect(mocks.deleteContact).not.toHaveBeenCalled();
    expect(mocks.listAuditLogs).not.toHaveBeenCalled();
  });

  it("un token distinto no autentica", async () => {
    await expect(requireAgent(bearer("otro"))).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});

describe("GET /api/automations/conversations/[id]", () => {
  const conversation = {
    id: resourceId,
    contactName: "Ana",
    lastMessage: "dato privado",
    automationMode: "human",
    status: "open",
    priority: "high",
    labels: ["VIP"],
  };
  const call = (token: string, id: string = resourceId) => readConversationState(bearer(token), params({ id }));

  it("devuelve solo los cuatro campos de control", async () => {
    mocks.getConversation.mockResolvedValue(conversation);
    const response = await call("token-n8n-de-prueba");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: { automationMode: "human", status: "open", priority: "high", labels: ["VIP"] },
    });
  });

  it("rechaza otro token, incluido el de API", async () => {
    expect((await call("token-api-de-prueba")).status).toBe(401);
    expect(mocks.getConversation).not.toHaveBeenCalled();
  });

  it("responde 404 a un id que no es UUID sin consultar", async () => {
    expect((await call("token-n8n-de-prueba", "abc")).status).toBe(404);
    expect(mocks.getConversation).not.toHaveBeenCalled();
  });

  it("responde 503 sin N8N_WEBHOOK_TOKEN", async () => {
    vi.stubEnv("N8N_WEBHOOK_TOKEN", "");
    vi.resetModules();
    const route = await import("@/app/api/automations/conversations/[id]/route");
    const response = await route.GET(bearer("x"), params({ id: resourceId }));
    expect(response.status).toBe(503);
  });
});

describe("registro de errores", () => {
  const logged = (error: unknown) => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = handleError(error);
    expect(response.status).toBe(bad("X", "x", 500).status);
    return spy.mock.calls.flat().join(" ");
  };

  it("registra la causa sin la consulta ni los parámetros", () => {
    const output = logged(
      new DrizzleQueryError("insert into contact values ($1)", ["ana@example.com"], new Error("duplicate key")),
    );
    expect(output).toContain("duplicate key");
    expect(output).not.toContain("ana@example.com");
    expect(output).not.toContain("insert into");
  });

  it("oculta el valor que Postgres cita en la causa", () => {
    const cause = new Error('invalid input syntax for type uuid: "+52 55 0000 0000"');
    const output = logged(new DrizzleQueryError("select 1", ["+52 55 0000 0000"], cause));
    expect(output).toContain("invalid input syntax for type uuid");
    expect(output).not.toContain("0000");
  });
});

describe("contraseña del owner", () => {
  async function productionBootstrap(extra: Record<string, string>) {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CRON_SECRET", "cron-de-prueba");
    vi.stubEnv("INGEST_TOKEN", "ingesta-de-prueba");
    vi.stubEnv("SEED_OWNER_PASSWORD", undefined);
    vi.stubEnv("NEXO_OWNER_PASSWORD", undefined);
    for (const [key, value] of Object.entries(extra)) vi.stubEnv(key, value);
    vi.resetModules();
    vi.spyOn(console, "error").mockImplementation(() => {});
    // Primera consulta: el workspace existe. Segunda: todavía no hay owner.
    mocks.select.mockImplementationOnce(() => rows([{ id: resourceId }])).mockImplementation(() => rows([]));
    const { POST } = await import("@/app/api/auth/bootstrap/route");
    return POST(bearer("cron-de-prueba", "POST"));
  }

  it.each<[string, Record<string, string>]>([
    ["sin definir", {}],
    ["vacía", { SEED_OWNER_PASSWORD: "" }],
    ["por defecto", { SEED_OWNER_PASSWORD: "nexo123" }],
    ["de .env.example", { SEED_OWNER_PASSWORD: "REEMPLAZAR_CON_PASSWORD_DEL_OWNER" }],
  ])("producción no crea el owner con la contraseña %s", async (_name, extra) => {
    expect((await productionBootstrap(extra)).status).toBe(500);
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("con una contraseña propia sí crea el owner", async () => {
    mocks.insert.mockImplementation(() => ({
      values: () => ({ onConflictDoNothing: () => Promise.resolve() }),
    }));
    const response = await productionBootstrap({ SEED_OWNER_PASSWORD: "una-contraseña-larga" });
    expect(response.status).toBe(200);
    expect(mocks.insert).toHaveBeenCalled();
  });

  it("bootstrap se detiene si hay secretos de ejemplo", async () => {
    const response = await productionBootstrap({
      SEED_OWNER_PASSWORD: "una-contraseña-larga",
      JWT_SECRET: "dev-only-change-me",
    });
    expect(response.status).toBe(500);
    expect(mocks.select).not.toHaveBeenCalled();
  });

  it.each(["", "nexo123"])("seed-demo rechaza una base remota con la contraseña '%s'", (password) => {
    const script = fileURLToPath(new URL("../scripts/seed-demo.mjs", import.meta.url));
    const run = spawnSync(process.execPath, [script, "--remote-ok"], {
      // `.invalid` nunca resuelve: ni siquiera un fallo del freno llegaría a una base.
      env: { ...process.env, DATABASE_URL: "postgres://u:p@db.invalid:5432/x", SEED_OWNER_PASSWORD: password },
      encoding: "utf8",
    });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("Define SEED_OWNER_PASSWORD");
    // Arranca un proceso de Node: con la suite entera en paralelo supera los 5 s por defecto.
  }, 30_000);
});

describe("docs/rls-policies.sql", () => {
  it("es deny-all: no crea políticas ni concede privilegios", () => {
    const sql = readFileSync(new URL("../docs/rls-policies.sql", import.meta.url), "utf8")
      .split("\n")
      .filter((line) => !line.trim().startsWith("--"))
      .join("\n");
    expect(sql).not.toMatch(/CREATE POLICY|\bGRANT\b/i);
    expect(sql).toContain("DROP POLICY IF EXISTS nexo_read_only");
    expect(sql).toContain("REVOKE ALL ON ALL TABLES");
  });
});
