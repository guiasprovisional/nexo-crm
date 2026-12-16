import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  select: vi.fn(),
  update: vi.fn(),
  insert: vi.fn(),
  publishEvent: vi.fn(),
  proposeReply: vi.fn(),
}));

function queryWithRows<T>(rows: T[]): Record<string, unknown> {
  const query: Record<string, unknown> = {};
  for (const name of ["from", "where", "orderBy", "limit", "set", "values", "onConflictDoNothing"]) {
    query[name] = () => query;
  }
  query.then = (
    resolve: (value: T[]) => unknown,
    reject?: (error: unknown) => unknown,
  ) => Promise.resolve(rows).then(resolve, reject);
  return query;
}

vi.mock("@/lib/db", () => ({
  db: { select: mocks.select, update: mocks.update, insert: mocks.insert },
  sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({ strings, values }),
}));

vi.mock("@/lib/events", () => ({ publishEvent: mocks.publishEvent }));
vi.mock("@/lib/ai", () => ({ proposeReply: mocks.proposeReply }));

import { evaluateRules, matchesConditions, ruleInternals } from "@/lib/rules";

const event = {
  type: "message.created",
  aggregateType: "conversation",
  aggregateId: "11111111-1111-1111-1111-111111111111",
  payload: { text: "Necesito una factura", channel: "web", status: "open" },
};

describe("condiciones de reglas", () => {
  it("equals compara el valor del payload", () => {
    expect(matchesConditions({ channel: "web" }, event.payload)).toBe(true);
    expect(matchesConditions({ channel: "telegram" }, event.payload)).toBe(false);
  });

  it("contains busca dentro de strings y arrays", () => {
    expect(matchesConditions({ text: { operator: "contains", value: "factura" } }, event.payload)).toBe(true);
    expect(
      ruleInternals.normalizeActions([{ type: "add_label", value: "facturacion" }]),
    ).toEqual([{ type: "add_label", value: "facturacion" }]);
    expect(
      matchesConditions({ tags: { operator: "contains", value: "urgente" } }, { tags: ["urgente", "web"] }),
    ).toBe(true);
  });

  it("in y exists funcionan con valores ausentes", () => {
    expect(matchesConditions({ status: { operator: "in", value: ["open", "pending"] } }, event.payload)).toBe(true);
    expect(matchesConditions({ missing: { operator: "exists", value: false } }, event.payload)).toBe(true);
    expect(matchesConditions({ status: { operator: "exists" } }, event.payload)).toBe(true);
  });
});

describe("evaluateRules", () => {
  it("traga errores de carga sin lanzar", async () => {
    mocks.select.mockImplementation(() => {
      throw new Error("DB_DOWN");
    });
    await expect(evaluateRules(event)).resolves.toBeUndefined();
  });

  it("publica rule.failed cuando una acción falla, sin romper la ingesta", async () => {
    const rule = {
      id: "22222222-2222-2222-2222-222222222222",
      active: true,
      conditions: { channel: "web" },
      actions: [{ type: "reply_with_ai" }],
      priority: 0,
    };
    mocks.select.mockReset();
    // loadRules pide primero el workspace y después las reglas.
    mocks.select.mockImplementationOnce(() => queryWithRows([{ id: "workspace-1" }]));
    mocks.select.mockImplementationOnce(() => queryWithRows([rule]));
    mocks.select.mockImplementation(() => queryWithRows([]));
    mocks.insert.mockImplementation(() => queryWithRows([]));
    mocks.proposeReply.mockRejectedValue(new Error("AI_DOWN"));

    await expect(evaluateRules(event)).resolves.toBeUndefined();
    expect(mocks.proposeReply).toHaveBeenCalledWith(event.aggregateId);
    expect(mocks.publishEvent).toHaveBeenCalledWith(
      "rule.failed",
      expect.objectContaining({ error: "AI_DOWN", ruleId: rule.id }),
    );
  });
});

describe("evento de la ingesta (aggregateType message)", () => {
  const conversationId = "33333333-3333-3333-3333-333333333333";
  const ingestEvent = (direction: string) => ({
    type: "message.received",
    aggregateType: "message",
    aggregateId: "44444444-4444-4444-4444-444444444444",
    payload: { conversationId, channel: "web", direction, text: "hola" },
  });

  async function run(actions: unknown[], automationMode: string, direction = "inbound") {
    const inserted: unknown[] = [];
    const updated: unknown[] = [];
    mocks.proposeReply.mockReset();
    mocks.select.mockReset();
    mocks.select.mockImplementationOnce(() => queryWithRows([{ id: "workspace-1" }]));
    mocks.select.mockImplementationOnce(() =>
      queryWithRows([{ id: "22222222-2222-2222-2222-222222222222", conditions: {}, actions }]),
    );
    mocks.select.mockImplementation(() => queryWithRows([{ id: "row-1", automationMode }]));
    mocks.insert.mockImplementation(() => ({
      ...queryWithRows([]),
      values: (value: unknown) => {
        inserted.push(value);
        return queryWithRows([]);
      },
    }));
    mocks.update.mockImplementation(() => ({
      set: (value: unknown) => {
        updated.push(value);
        return queryWithRows([]);
      },
    }));
    await evaluateRules(ingestEvent(direction));
    return { inserted, updated };
  }

  it("aplica etiqueta, asignación y prioridad a la conversación del payload", async () => {
    const assignee = "55555555-5555-5555-5555-555555555555";
    const { inserted, updated } = await run(
      [
        { type: "add_label", value: "vip" },
        { type: "assign", value: assignee },
        { type: "set_priority", value: "urgent" },
      ],
      "automatic",
    );
    expect(inserted).toContainEqual({ conversationId, labelId: "row-1" });
    expect(updated).toContainEqual(expect.objectContaining({ assigneeAgentId: assignee }));
    expect(updated).toContainEqual(expect.objectContaining({ priority: "urgent" }));
    // El registro de la ejecución apunta a la conversación, no al mensaje.
    expect(inserted).toContainEqual(expect.objectContaining({ conversationId, status: "success" }));
  });

  it("reply_with_ai propone solo en modo automático y para mensajes entrantes", async () => {
    await run([{ type: "reply_with_ai" }], "automatic");
    expect(mocks.proposeReply).toHaveBeenCalledWith(conversationId);
    await run([{ type: "reply_with_ai" }], "human");
    expect(mocks.proposeReply).not.toHaveBeenCalled();
    await run([{ type: "reply_with_ai" }], "automatic", "outbound");
    expect(mocks.proposeReply).not.toHaveBeenCalled();
  });
});
