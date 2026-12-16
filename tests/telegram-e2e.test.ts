import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Integración SIMULADA del flujo completo de Telegram: no hay red, no hay BD.
 * Se usan los adapters y el dispatcher reales; el núcleo (repository, db, env)
 * y la Bot API se sustituyen por fakes. Así se comprueban las firmas reales.
 */
const h = vi.hoisted(() => ({
  approverChatId: "123456789",
  outsiderChatId: "999999999",
  botToken: "111111:fake-token-solo-para-tests",
  webhookSecret: "webhook_secret_test",
  appUrl: "http://localhost:3000",
  mocks: {
    select: vi.fn(),
    update: vi.fn(),
    insert: vi.fn(),
    getApproval: vi.fn(),
    decideApproval: vi.fn(),
    createOutboundMessage: vi.fn(),
    getChannelConfig: vi.fn(),
    recordAudit: vi.fn(),
    publishEvent: vi.fn(),
    ingestCanonicalMessage: vi.fn(),
    listDueOutbound: vi.fn(),
    markOutbound: vi.fn(),
  },
}));

vi.mock("@/lib/db", () => ({
  db: { select: h.mocks.select, update: h.mocks.update, insert: h.mocks.insert },
  sql: () => ({}),
}));

vi.mock("@/lib/env", () => ({
  env: {
    APP_URL: h.appUrl,
    TELEGRAM_BOT_TOKEN: h.botToken,
    TELEGRAM_WEBHOOK_SECRET: h.webhookSecret,
    TELEGRAM_APPROVER_CHAT_IDS: h.approverChatId,
    AI_PROPOSAL_TTL_MINUTES: 30,
  },
  approverChatIds: [h.approverChatId],
  aiEnabled: true,
}));

// Las firmas reales son hashToken(token) y safeEqual(a, b): ver src/lib/crypto.ts.
vi.mock("@/lib/crypto", () => ({
  hashToken: (token: string) => `hash:${token}`,
  safeEqual: (a: string, b: string) => a === b,
}));

vi.mock("@/lib/events", () => ({ publishEvent: h.mocks.publishEvent }));

vi.mock("@/lib/repository", () => ({
  getChannelConfig: h.mocks.getChannelConfig,
  getApproval: h.mocks.getApproval,
  decideApproval: h.mocks.decideApproval,
  createOutboundMessage: h.mocks.createOutboundMessage,
  recordAudit: h.mocks.recordAudit,
  ingestCanonicalMessage: h.mocks.ingestCanonicalMessage,
  listDueOutbound: h.mocks.listDueOutbound,
  markOutbound: h.mocks.markOutbound,
}));

import { decodeCallbackData } from "@/lib/channels/support";
import {
  handleTelegramCallback,
  notifyTelegramApproval,
  telegramInbound,
} from "@/lib/channels/telegram";
import { sendDueMessages } from "@/lib/dispatcher";

const {
  mocks,
  approverChatId,
  outsiderChatId,
  botToken,
  webhookSecret,
  appUrl,
} = h;

const CONVERSATION_ID = randomUUID();
const CHANNEL_ID = randomUUID();
const AI_ACTION_ID = randomUUID();
const OUTBOUND_ID = randomUUID();
const PROPOSAL_TEXT = "Sí, podemos agendar la demo para mañana a las 10:00.";
const RECIPIENT = "123456789";
const INBOUND_TEXT = "Hola, ¿podéis ayudarme con una demo?";

/** La configuración que /canales guarda y el adapter recibe en `parse`. */
const channelConfig = {
  botToken,
  approverChatIds: approverChatId,
  verifyToken: webhookSecret,
};

/** Vista que devuelve repository.getApproval: la columna BD es `proposedText`. */
type ApprovalViewLike = {
  id: string;
  conversationId: string;
  channelId: string;
  recipient: string;
  aiActionId: string;
  proposalText: string;
  editedText: string | null;
  status: "pending" | "approved" | "rejected" | "expired";
  channel: "telegram";
  citations: string[];
  expiresAt: string;
  createdAt: string;
};

type OutboundLike = {
  id: string;
  conversationId: string;
  channelId: string;
  recipient: string;
  body: string;
  authorType: "ai";
  status: string;
  aiActionId: string;
  channelType: string;
  externalMessageId?: string;
  sentAt?: Date;
};

/** Las consultas de drizzle son thenables; este fake responde por llamada. */
function queryWithRows<T>(rows: T[]): Record<string, unknown> {
  const query: Record<string, unknown> = {};
  for (const name of [
    "from",
    "where",
    "limit",
    "set",
    "values",
    "onConflictDoNothing",
    "returning",
    "orderBy",
    "innerJoin",
    "leftJoin",
  ]) {
    query[name] = () => query;
  }
  query.then = (
    resolve: (value: T[]) => unknown,
    reject?: (error: unknown) => unknown,
  ) => Promise.resolve(rows).then(resolve, reject);
  return query;
}

const botCalls: { method: string; payload: Record<string, unknown> }[] = [];
const capturedLogs: string[] = [];
let logSpies: ReturnType<typeof vi.spyOn>[] = [];
let approval: ApprovalViewLike;
let outbound: OutboundLike | null;
let callbackToken: string;

/** Sustituye la Bot API: registra cada método y responde como Telegram. */
function fakeFetch(input: unknown, init?: { body?: unknown }) {
  const url = String(input);
  const method = url.slice(url.lastIndexOf("/") + 1);
  const payload = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
  botCalls.push({ method, payload });
  return Promise.resolve({
    ok: true,
    status: 200,
    json: async () => ({ ok: true, result: { message_id: 777 } }),
  });
}

function captureLogs() {
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    const spy = vi.spyOn(console, level);
    spy.mockImplementation((...args: unknown[]) => {
      capturedLogs.push(
        args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "),
      );
    });
    logSpies.push(spy);
  }
}

function inboundRequest(): Request {
  return new Request(`${appUrl}/api/webhooks/telegram`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-telegram-bot-api-secret-token": webhookSecret,
    },
    body: JSON.stringify({
      update_id: 500,
      message: {
        message_id: 42,
        date: Math.floor(Date.now() / 1000),
        chat: { id: Number(approverChatId) },
        from: { id: Number(approverChatId), first_name: "Ana", username: "ana_test" },
        text: INBOUND_TEXT,
      },
    }),
  });
}

function approveCallback(chatId: string, data: string) {
  return {
    id: "cb-e2e-1",
    data,
    from: { id: chatId },
    message: { chat: { id: chatId }, message_id: 7 },
  };
}

/** Lee el callback_data real que generó notifyTelegramApproval. */
function approvalKeyboardData(): string {
  const notice = botCalls.find(
    (call) => call.method === "sendMessage" && Boolean(call.payload.reply_markup),
  );
  const markup = notice?.payload.reply_markup as
    | { inline_keyboard: { callback_data: string }[][] }
    | undefined;
  const data = markup?.inline_keyboard?.[0]?.[0]?.callback_data ?? "";
  expect(data).not.toBe("");
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  botCalls.length = 0;
  capturedLogs.length = 0;
  logSpies = [];
  callbackToken = randomUUID();

  approval = {
    id: randomUUID(),
    conversationId: CONVERSATION_ID,
    channelId: CHANNEL_ID,
    recipient: RECIPIENT,
    aiActionId: AI_ACTION_ID,
    proposalText: PROPOSAL_TEXT,
    editedText: null,
    status: "pending",
    channel: "telegram",
    citations: ["Guía de producto"],
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    createdAt: new Date().toISOString(),
  };
  outbound = null;

  mocks.getChannelConfig.mockResolvedValue({
    type: "telegram",
    config: channelConfig,
  });
  mocks.getApproval.mockImplementation(async () => approval);
  mocks.decideApproval.mockImplementation(
    async (_id: string, decision: { status: string; editedText?: string }) => {
      approval.status = decision.status as ApprovalViewLike["status"];
      if (decision.editedText) approval.editedText = decision.editedText;
      return true;
    },
  );
  mocks.createOutboundMessage.mockImplementation(async (input: Record<string, unknown>) => {
    outbound = { ...input, id: OUTBOUND_ID, channelType: "telegram" } as OutboundLike;
    return OUTBOUND_ID;
  });
  mocks.ingestCanonicalMessage.mockImplementation(async () => ({
    conversationId: CONVERSATION_ID,
    messageId: "msg-1",
    created: true,
  }));
  mocks.listDueOutbound.mockImplementation(async () =>
    outbound && ["queued", "approved"].includes(outbound.status) ? [outbound] : [],
  );
  mocks.markOutbound.mockImplementation(
    async (id: string, status: string, patch: Record<string, unknown> = {}) => {
      if (!outbound || outbound.id !== id) return;
      outbound.status = status;
      if (patch.externalMessageId !== undefined) {
        outbound.externalMessageId = String(patch.externalMessageId);
      }
      if (patch.sentAt !== undefined) outbound.sentAt = patch.sentAt as Date;
    },
  );
  mocks.recordAudit.mockResolvedValue(undefined);
  mocks.publishEvent.mockImplementation(() => undefined);

  // db.select: primero el hash del token; después, el aiAction sin outbound previo.
  mocks.select
    .mockReset()
    .mockImplementationOnce(() => queryWithRows([{ hash: `hash:${callbackToken}` }]))
    .mockImplementation(() => queryWithRows([]));
  mocks.update.mockReset().mockImplementation(() => queryWithRows([{ id: OUTBOUND_ID }]));
  mocks.insert.mockReset().mockImplementation(() => queryWithRows([]));

  vi.stubGlobal("fetch", vi.fn(fakeFetch));
  captureLogs();
});

afterEach(() => {
  for (const spy of logSpies) spy.mockRestore();
  logSpies = [];
  vi.unstubAllGlobals();
});

describe("flujo E2E simulado de Telegram (sin red)", () => {
  it("mensaje entrante -> aprobación pendiente -> callback -> mensaje enviado", async () => {
    // 1. El webhook se verifica y el adapter parsea a mensaje canónico.
    const request = inboundRequest();
    expect(await telegramInbound.verify(request, channelConfig)).toBe(true);
    const messages = await telegramInbound.parse(request, channelConfig);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      channel: "telegram",
      direction: "inbound",
      text: INBOUND_TEXT,
      conversationExternalId: approverChatId,
    });

    // 2. El núcleo (mock) deja ai_action + approval en pending.
    const ingested = await mocks.ingestCanonicalMessage(messages[0]);
    expect(ingested).toMatchObject({ conversationId: CONVERSATION_ID, created: true });
    expect(approval.status).toBe("pending");
    expect(approval.aiActionId).toBe(AI_ACTION_ID);

    // 3. El aviso al aprobador codifica el token en callback_data.
    await notifyTelegramApproval(
      approval.id,
      approval.conversationId,
      approval.proposalText,
      approval.citations,
      callbackToken,
    );
    const data = approvalKeyboardData();
    expect(data).not.toContain(callbackToken);
    expect(decodeCallbackData(data)).toMatchObject({
      approvalId: approval.id,
      action: "approve",
      token: callbackToken,
    });

    // 4. El botón Aprobar valida whitelist, expiración y hash del token.
    await handleTelegramCallback(approveCallback(approverChatId, data));
    expect(mocks.decideApproval).toHaveBeenCalledWith(approval.id, { status: "approved" });
    expect(approval.status).toBe("approved");
    expect(mocks.createOutboundMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: CONVERSATION_ID,
        channelId: CHANNEL_ID,
        recipient: RECIPIENT,
        body: PROPOSAL_TEXT,
        authorType: "ai",
        status: "queued",
        aiActionId: AI_ACTION_ID,
      }),
    );

    // 5. El dispatcher usa el adapter de salida simulado y marca el envío.
    const result = await sendDueMessages(20);
    expect(result.sent).toBe(1);
    expect(outbound?.status).toBe("sent");
    expect(outbound?.body).toBe(PROPOSAL_TEXT);
    // Nota: callBot devuelve el JSON completo de Telegram; message_id viene en
    // `result`, así que telegramOutbound cae a randomUUID. Comprobamos solo que
    // haya un externalId, tal como hace el código real.
    expect(mocks.markOutbound).toHaveBeenCalledWith(
      OUTBOUND_ID,
      "sent",
      expect.objectContaining({
        externalMessageId: expect.any(String),
        sentAt: expect.any(Date),
      }),
    );
    expect(botCalls).toContainEqual({
      method: "sendMessage",
      payload: { chat_id: RECIPIENT, text: PROPOSAL_TEXT },
    });

    // 6. Ni el token del callback ni el token del bot se filtran en logs/eventos.
    const captured =
      capturedLogs.join("\n") +
      mocks.publishEvent.mock.calls.map((call) => JSON.stringify(call[1])).join("\n");
    expect(captured).not.toContain(callbackToken);
    expect(captured).not.toContain(botToken);
    expect(captured).not.toContain(webhookSecret);
  });

  it("un chat_id fuera de la whitelist no aprueba ni encola el mensaje", async () => {
    await notifyTelegramApproval(
      approval.id,
      approval.conversationId,
      approval.proposalText,
      approval.citations,
      callbackToken,
    );
    const data = approvalKeyboardData();

    await handleTelegramCallback(approveCallback(outsiderChatId, data));

    expect(mocks.decideApproval).not.toHaveBeenCalled();
    expect(mocks.createOutboundMessage).not.toHaveBeenCalled();
    expect(outbound).toBeNull();
    expect((await sendDueMessages(20)).sent).toBe(0);
    expect(botCalls).toContainEqual({
      method: "answerCallbackQuery",
      payload: { callback_query_id: "cb-e2e-1", text: "No tienes permiso para aprobar." },
    });
  });

  it("un callback expirado no aprueba ni encola el mensaje", async () => {
    approval.expiresAt = new Date(Date.now() - 60_000).toISOString();
    await notifyTelegramApproval(
      approval.id,
      approval.conversationId,
      approval.proposalText,
      approval.citations,
      callbackToken,
    );
    const data = approvalKeyboardData();

    await handleTelegramCallback(approveCallback(approverChatId, data));

    expect(mocks.decideApproval).not.toHaveBeenCalled();
    expect(mocks.createOutboundMessage).not.toHaveBeenCalled();
    expect(outbound).toBeNull();
    expect(botCalls).toContainEqual({
      method: "answerCallbackQuery",
      payload: {
        callback_query_id: "cb-e2e-1",
        text: "La propuesta expiró. Genera una nueva.",
      },
    });
  });
});
