import { randomUUID } from "node:crypto";
import { getTableName, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Human-in-the-Loop sin red ni BD: en modo humano nada automático se aprueba ni
 * se envía. Se usan el dispatcher, los adapters y las rutas reales.
 */
const h = vi.hoisted(() => ({
  rows: {} as Record<string, Record<string, unknown>[]>,
  updated: {} as Record<string, Record<string, unknown>[]>,
  writes: [] as { op: string; table: string; values: Record<string, unknown>; where: unknown }[],
  mocks: {
    publishEvent: vi.fn(),
    getApproval: vi.fn(),
    decideApproval: vi.fn(),
    createOutboundMessage: vi.fn(),
    recordAudit: vi.fn(),
    getChannelConfig: vi.fn(),
    listDueOutbound: vi.fn(),
    markOutbound: vi.fn(),
    getConversation: vi.fn(),
    updateConversation: vi.fn(),
    ingestCanonicalMessage: vi.fn(),
    getAutomationMode: vi.fn(),
    resolveOutboundRecipient: vi.fn(),
    recordHumanReply: vi.fn(),
  },
}));

/** Drizzle falso: filas por tabla y registro de escrituras (solo `delete` mira el WHERE). */
vi.mock("@/lib/db", async () => {
  const { getTableName } = await import("drizzle-orm");
  const { PgDialect } = await import("drizzle-orm/pg-core");
  type Table = Parameters<typeof getTableName>[0];

  function chain(op: string, table?: Table) {
    let name = table ? getTableName(table) : "";
    let values: Record<string, unknown> = {};
    let where: unknown;
    const run = () => {
      const rows = (h.rows[name] ??= []);
      if (op === "select") return rows;
      h.writes.push({ op, table: name, values, where });
      if (op === "update") return h.updated[name] ?? [];
      if (op === "delete") {
        const { params } = new PgDialect().sqlToQuery(where as Parameters<InstanceType<typeof PgDialect>["sqlToQuery"]>[0]);
        h.rows[name] = rows.filter((row) => !params.includes(row.dedupeKey));
        return [];
      }
      const key = values.dedupeKey ?? values.externalMessageId;
      if (key && rows.some((row) => (row.dedupeKey ?? row.externalMessageId) === key)) return [];
      const row = { id: randomUUID(), ...values };
      rows.push(row);
      return [row];
    };
    const query: Record<string, unknown> = {
      from: (from: Table) => ((name = getTableName(from)), query),
      values: (next: Record<string, unknown>) => ((values = next), query),
      set: (next: Record<string, unknown>) => ((values = next), query),
      where: (next: unknown) => ((where = next), query),
      then: (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) =>
        Promise.resolve().then(run).then(resolve, reject),
    };
    for (const method of ["innerJoin", "orderBy", "limit", "returning", "onConflictDoNothing", "onConflictDoUpdate"]) {
      query[method] = () => query;
    }
    return query;
  }

  return {
    db: {
      select: () => chain("select"),
      insert: (table: Table) => chain("insert", table),
      update: (table: Table) => chain("update", table),
      delete: (table: Table) => chain("delete", table),
    },
  };
});

vi.mock("@/lib/env", () => ({
  env: { TELEGRAM_BOT_TOKEN: "test-bot-token", TELEGRAM_WEBHOOK_SECRET: "secreto" },
  approverChatIds: ["123"],
  aiEnabled: true,
}));
vi.mock("@/lib/crypto", () => ({
  hashToken: (token: string) => `hash:${token}`,
  safeEqual: (a: string, b: string) => a === b,
}));
vi.mock("@/lib/events", () => ({ publishEvent: h.mocks.publishEvent }));
vi.mock("@/lib/repository", () => ({ ...h.mocks }));
vi.mock("@/lib/crm", () => ({ ...h.mocks }));
vi.mock("@/lib/auth", () => ({
  requireAgent: async () => ({ id: "agent-1", email: "ana@test.local", displayName: "Ana" }),
}));

import { POST as approve } from "@/app/api/approvals/[id]/approve/route";
import { POST as reply } from "@/app/api/conversations/[id]/messages/route";
import { PATCH as patchConversation } from "@/app/api/conversations/[id]/route";
import { POST as telegramWebhook } from "@/app/api/webhooks/telegram/route";
import { approvals, conversations, events, messages, outboundMessages, workspaces } from "@/db/schema";
import { encodeCallbackData } from "@/lib/channels/support";
import { handleTelegramCallback, handleTelegramText } from "@/lib/channels/telegram";
import { sendDueMessages } from "@/lib/dispatcher";

const approvalId = randomUUID();
const conversationId = randomUUID();
const token = randomUUID();
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

const table = (value: Parameters<typeof getTableName>[0]) => getTableName(value);
const writesTo = (op: string, target: Parameters<typeof getTableName>[0]) =>
  h.writes.filter((write) => write.op === op && write.table === table(target));

/** El fake devuelve la misma fila para el modo y para el contacto del hilo. */
function conversationIn(mode: "automatic" | "human") {
  h.rows[table(conversations)] = [{ mode, visitorId: "web:visitor-1" }];
  h.mocks.getAutomationMode.mockResolvedValue(mode);
}

function jsonRequest(method: string, payload: unknown, headers: Record<string, string> = {}) {
  return new Request("http://localhost/api", {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(payload),
  });
}

function queued(authorType: "ai" | "human", channelType: "web" | "telegram") {
  return {
    id: "out-1",
    conversationId,
    workspaceId: "ws-1",
    channelType,
    recipient: "123",
    body: "Claro, te ayudo.",
    authorType,
    status: "queued",
  };
}

function button(action: "approve" | "edit" | "reject") {
  return {
    id: "cb-1",
    data: encodeCallbackData({ approvalId, action, token }),
    from: { id: 123 },
    message: { chat: { id: 123 } },
  };
}

function pendingEdit() {
  h.rows[table(events)] = [
    { payload: { approvalId, token, expiresAt: Date.now() + 60_000, chatId: "123" }, dedupeKey: "telegram:edit:123" },
  ];
}

const sentToTelegram = () =>
  vi.mocked(fetch).mock.calls.map(([url, init]) => ({
    method: String(url).split("/").pop(),
    text: String((JSON.parse(String(init?.body)) as { text?: string }).text),
  }));

const webEvents = () => h.mocks.publishEvent.mock.calls.filter(([name]) => name === "message.created");

beforeEach(() => {
  vi.resetAllMocks();
  h.writes.length = 0;
  h.rows = {
    [table(workspaces)]: [{ id: "ws-1" }],
    [table(approvals)]: [{ hash: `hash:${token}` }],
  };
  h.updated = { [table(outboundMessages)]: [{ id: "out-1" }] };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 1 } }) })),
  );
  h.mocks.getChannelConfig.mockResolvedValue({ id: "ch-1", config: { botToken: "test-bot-token" } });
  h.mocks.getApproval.mockResolvedValue({
    id: approvalId,
    conversationId,
    channelId: "ch-1",
    recipient: "123",
    aiActionId: null,
    proposalText: "Claro, te ayudo.",
    editedText: null,
    status: "pending",
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  h.mocks.decideApproval.mockResolvedValue(true);
  h.mocks.createOutboundMessage.mockResolvedValue({ id: "out-1", created: true });
  h.mocks.getConversation.mockResolvedValue({
    id: conversationId,
    channelId: "ch-1",
    status: "open",
    priority: "normal",
    automationMode: "automatic",
  });
  h.mocks.updateConversation.mockResolvedValue(true);
  h.mocks.resolveOutboundRecipient.mockResolvedValue("123");
});

describe("dispatcher", () => {
  it.each(["telegram", "web"] as const)("modo humano: una respuesta de IA en cola no sale (%s)", async (channel) => {
    conversationIn("human");
    h.mocks.listDueOutbound.mockResolvedValue([queued("ai", channel)]);

    const result = await sendDueMessages();

    expect(result).toMatchObject({ sent: 0, failed: 1 });
    expect(h.mocks.markOutbound).toHaveBeenCalledExactlyOnceWith("out-1", "failed", {
      error: expect.stringContaining("modo humano"),
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(writesTo("insert", messages)).toHaveLength(0);
    expect(webEvents()).toHaveLength(0);
  });

  it("modo humano: la respuesta escrita por una persona sí sale", async () => {
    conversationIn("human");
    h.mocks.listDueOutbound.mockResolvedValue([queued("human", "telegram")]);

    expect(await sendDueMessages()).toMatchObject({ sent: 1, failed: 0 });
    expect(sentToTelegram()).toEqual([{ method: "sendMessage", text: "Claro, te ayudo." }]);
    // Su ruta ya la guardó en el hilo.
    expect(writesTo("insert", messages)).toHaveLength(0);
  });

  it("web: la IA aprobada entra una sola vez al hilo y llega al visitante", async () => {
    conversationIn("automatic");
    h.mocks.listDueOutbound.mockResolvedValue([queued("ai", "web")]);

    await sendDueMessages();
    await sendDueMessages(); // reintento del mismo mensaje

    expect(h.rows[table(messages)]).toHaveLength(1);
    expect(h.rows[table(messages)][0]).toMatchObject({
      senderType: "bot",
      direction: "outbound",
      bodyText: "Claro, te ayudo.",
      externalMessageId: "outbound:out-1",
    });
    expect(webEvents()[0][1]).toMatchObject({ visitorId: "visitor-1", text: "Claro, te ayudo." });
  });

  it("web: la respuesta humana llega al visitante sin duplicarse en el hilo", async () => {
    conversationIn("human");
    h.mocks.listDueOutbound.mockResolvedValue([queued("human", "web")]);

    await sendDueMessages();

    expect(webEvents()[0][1]).toMatchObject({ visitorId: "visitor-1", senderType: "agent" });
    expect(writesTo("insert", messages)).toHaveLength(0);
  });
});

describe("aprobaciones", () => {
  it("la API responde 409 en modo humano y no decide ni encola", async () => {
    conversationIn("human");

    const response = await approve(jsonRequest("POST", {}), ctx(approvalId));

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: "HUMAN_MODE" } });
    expect(h.mocks.decideApproval).not.toHaveBeenCalled();
    expect(h.mocks.createOutboundMessage).not.toHaveBeenCalled();
  });

  it.each(["approve", "edit"] as const)("botón de Telegram '%s' bloqueado en modo humano", async (action) => {
    conversationIn("human");

    await handleTelegramCallback(button(action));

    expect(h.mocks.decideApproval).not.toHaveBeenCalled();
    expect(h.mocks.createOutboundMessage).not.toHaveBeenCalled();
    expect(sentToTelegram()).toEqual([
      { method: "answerCallbackQuery", text: expect.stringContaining("modo humano") },
    ]);
  });

  it("texto editado en Telegram tras pasar a humano: no se aprueba", async () => {
    conversationIn("human");
    pendingEdit();

    expect(await handleTelegramText({ chat: { id: 123 }, text: "Mi versión" })).toBe(true);

    expect(h.mocks.decideApproval).not.toHaveBeenCalled();
    expect(h.mocks.createOutboundMessage).not.toHaveBeenCalled();
    expect(sentToTelegram()[0].text).toContain("modo humano");
  });

  it("si la UI ya la rechazó (decideApproval = false), Telegram no encola", async () => {
    conversationIn("automatic");
    h.mocks.decideApproval.mockResolvedValue(false);

    await handleTelegramCallback(button("approve"));
    pendingEdit();
    await handleTelegramText({ chat: { id: 123 }, text: "Mi versión" });

    expect(h.mocks.decideApproval).toHaveBeenCalledTimes(2);
    expect(h.mocks.createOutboundMessage).not.toHaveBeenCalled();
    expect(h.mocks.recordAudit).not.toHaveBeenCalled();
    expect(sentToTelegram().map((call) => call.text)).toEqual([
      expect.stringContaining("ya fue decidida"),
      expect.stringContaining("ya fue decidida"),
    ]);
  });
});

describe("toma de control", () => {
  function expectAutomationStopped() {
    expect(writesTo("update", approvals)[0].values).toMatchObject({ status: "expired" });
    expect(h.mocks.recordAudit).toHaveBeenCalledWith(
      "ana@test.local",
      "approval.expired_human_mode",
      approvalId,
      { conversationId },
    );
    const [blocked] = writesTo("update", outboundMessages);
    expect(blocked.values).toMatchObject({ status: "failed" });
    // Las respuestas humanas en cola quedan fuera del bloqueo.
    const query = new PgDialect().sqlToQuery(blocked.where as SQL);
    expect(query.sql).toContain('"authorType" <>');
    expect(query.params).toContain("human");
  }

  beforeEach(() => {
    h.updated = { [table(approvals)]: [{ id: approvalId }] };
  });

  it("responder a mano pasa a humano antes de encolar, lo audita y caduca lo pendiente", async () => {
    const response = await reply(jsonRequest("POST", { text: "Te atiendo yo" }), ctx(conversationId));

    expect(response.status).toBe(202);
    expect(h.mocks.updateConversation).toHaveBeenCalledExactlyOnceWith(conversationId, { automationMode: "human" });
    expect(h.mocks.updateConversation.mock.invocationCallOrder[0]).toBeLessThan(
      h.mocks.createOutboundMessage.mock.invocationCallOrder[0],
    );
    expect(h.mocks.recordAudit).toHaveBeenCalledWith(
      "ana@test.local",
      "conversation.automation_mode",
      conversationId,
      { from: "automatic", to: "human", reason: "manual_reply" },
    );
    expectAutomationStopped();
  });

  it("el cambio de modo desde la bandeja caduca lo pendiente", async () => {
    await patchConversation(jsonRequest("PATCH", { automationMode: "human" }), ctx(conversationId));
    expectAutomationStopped();
  });

  it("un cambio que no toca el modo no caduca nada", async () => {
    await patchConversation(jsonRequest("PATCH", { status: "pending" }), ctx(conversationId));
    expect(h.writes).toHaveLength(0);
  });
});

describe("webhook de Telegram", () => {
  it("si la ingesta falla, el reintento del mismo update no se descarta", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const update = {
      update_id: 900,
      message: { message_id: 1, chat: { id: 555 }, from: { id: 555 }, text: "Hola" },
    };
    const deliver = () =>
      telegramWebhook(jsonRequest("POST", update, { "x-telegram-bot-api-secret-token": "secreto" }));
    h.mocks.ingestCanonicalMessage.mockRejectedValueOnce(new Error("caída temporal"));

    expect((await deliver()).status).toBe(500);
    expect(h.mocks.ingestCanonicalMessage).toHaveBeenCalledTimes(1);
    const retry = await deliver();

    expect(await retry.json()).toEqual({ data: { ingested: 1 } });
    expect(h.mocks.ingestCanonicalMessage).toHaveBeenCalledTimes(2);
    // Ya procesado: una tercera entrega sí es duplicado.
    expect(await (await deliver()).json()).toEqual({ data: { duplicate: true } });
  });
});
