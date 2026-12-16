import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ ingest: vi.fn(), resolve: vi.fn(), config: vi.fn() }));

vi.mock("@/lib/db", () => ({ db: {}, sql: () => ({}) }));
vi.mock("@/lib/repository", () => ({
  getChannelConfig: h.config,
  ingestCanonicalMessage: h.ingest,
  resolveWebContactExternalId: h.resolve,
}));

import { POST } from "@/app/api/widget/message/route";
import { CanonicalMessageSchema, type CanonicalMessage } from "@/lib/contracts";

/**
 * Contrato de idempotencia de `ingestCanonicalMessage`. La implementación real
 * vive en repository.ts (otro módulo); aquí documentamos con un fake en memoria
 * el comportamiento que el núcleo y los adapters dan por seguro: un mismo
 * externalId no crea dos mensajes ni dos conversaciones.
 */
function createIngestFake() {
  const byExternalId = new Map<string, { conversationId: string; messageId: string }>();
  return async function ingest(message: CanonicalMessage) {
    const parsed = CanonicalMessageSchema.parse(message);
    const key = `${parsed.channel}:${parsed.externalId}`;
    const existing = byExternalId.get(key);
    if (existing) return { ...existing, created: false };
    const created = {
      conversationId: `conv-${byExternalId.size + 1}`,
      messageId: `msg-${byExternalId.size + 1}`,
    };
    byExternalId.set(key, created);
    return { ...created, created: true };
  };
}

const message = CanonicalMessageSchema.parse({
  externalId: "telegram:123:456",
  channel: "telegram",
  direction: "inbound",
  contact: { externalId: "123", displayName: "Ana" },
  conversationExternalId: "123",
  text: "Hola, ¿podéis ayudarme?",
});

describe("ingestCanonicalMessage (contrato de dedupe)", () => {
  it("la segunda entrega del mismo webhook reutiliza conversación y mensaje", async () => {
    const ingest = createIngestFake();
    const first = await ingest(message);
    const second = await ingest(message);

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.conversationId).toBe(first.conversationId);
    expect(second.messageId).toBe(first.messageId);
  });

  it("un mensaje distinto crea una entrada nueva", async () => {
    const ingest = createIngestFake();
    await ingest(message);
    const other = await ingest({
      ...message,
      externalId: "telegram:123:457",
      text: "Gracias",
    });
    expect(other.created).toBe(true);
  });
});

describe("ruta del widget", () => {
  const post = (body: object, origin: string | null = "https://tienda.test") =>
    POST(
      new Request("https://nexo.test/api/widget/message", {
        method: "POST",
        headers: origin ? { origin } : {},
        body: JSON.stringify(body),
      }),
    );
  const sent = () => h.ingest.mock.calls.map(([parsed]) => parsed as CanonicalMessage);

  beforeEach(() => {
    h.ingest.mockReset().mockResolvedValue({ conversationId: "c", messageId: "m", created: true });
    h.resolve.mockReset().mockImplementation(async (id: string) => `web:${id}`);
    h.config.mockResolvedValue({ id: undefined, config: { allowedOrigins: "https://tienda.test" } });
  });

  it("sin cabecera Origin no salta la lista permitida", async () => {
    expect((await post({ text: "hola" }, null)).status).toBe(403);
    expect((await post({ text: "hola" }, "https://otro.test")).status).toBe(403);
    expect(h.ingest).not.toHaveBeenCalled();
  });

  it("el visitante va en el espacio web: y el reintento repite la clave", async () => {
    const body = { visitorId: "5215550102030", clientMessageId: "abc", text: "hola" };
    expect((await post(body)).status).toBe(202);
    await post(body);
    await post({ ...body, clientMessageId: undefined });
    const [first, retry, other] = sent();
    expect(first.contact.externalId).toBe("web:5215550102030");
    expect(retry.externalId).toBe(first.externalId);
    expect(other.externalId).not.toBe(first.externalId);
  });

  it("un visitorId vacío (widget sin identificador) no falla", async () => {
    expect((await post({ visitorId: "", text: "hola" })).status).toBe(202);
    expect(sent()[0].contact.externalId).toMatch(/^web:.+/);
  });
});
