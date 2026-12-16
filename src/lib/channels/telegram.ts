import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  CanonicalMessageSchema,
  SSE_EVENTS,
  type CanonicalMessage,
} from "@/lib/contracts";
import { aiActions, approvals, conversations, events, outboundMessages } from "@/db/schema";
import { approverChatIds, env } from "@/lib/env";
import { db } from "@/lib/db";
import { safeEqual } from "@/lib/crypto";
import { publishEvent } from "@/lib/events";
import {
  createOutboundMessage,
  decideApproval,
  getApproval,
  getChannelConfig,
  recordAudit,
} from "@/lib/repository";
import type { InboundAdapter, OutboundAdapter } from "./types";
import {
  asDate,
  asRecord,
  decodeCallbackData,
  encodeCallbackData,
  field,
  getWorkspaceId,
  hashCallbackToken,
  integer,
  readJsonBody,
  readRawBody,
  text,
} from "./support";
import type { Row } from "./support";

const API_BASE = "https://api.telegram.org/bot";
const EDIT_TTL_MS = 5 * 60_000;

async function callBot(
  botToken: string,
  method: string,
  payload: Record<string, unknown>,
): Promise<Row> {
  const response = await fetch(`${API_BASE}${botToken}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`TELEGRAM_API_${response.status}`);
  // Telegram responde { ok, result: { message_id, ... } }. Devolver `result`
  // permite persistir el ID real en lugar de generar uno aleatorio.
  const result = asRecord(field(asRecord(json), "result"));
  return Object.keys(result).length > 0 ? result : asRecord(json);
}

async function telegramConfig(): Promise<Record<string, unknown>> {
  try {
    return (await getChannelConfig("telegram"))?.config ?? {};
  } catch {
    return {};
  }
}

/** La whitelist puede venir de env o del canal guardado en la BD. */
async function allowedApprovers(config: Record<string, unknown>): Promise<Set<string>> {
  const ids = new Set<string>(approverChatIds);
  const configured = config.approverChatIds;
  const values = Array.isArray(configured)
    ? configured
    : text(configured).split(",").map((item) => item.trim());
  values.map((value) => text(value).trim()).filter(Boolean).forEach((id) => ids.add(id));
  return ids;
}

/**
 * `getApproval` devuelve una vista sin el hash: lo leemos directamente para
 * validar el token del callback sin exponerlo a la UI.
 */
async function readTokenHash(approvalId: string): Promise<string> {
  try {
    const [row] = await db
      .select({ hash: approvals.callbackTokenHash })
      .from(approvals)
      .where(eq(approvals.id, approvalId))
      .limit(1);
    return row?.hash ?? "";
  } catch {
    return "";
  }
}

export const telegramInbound: InboundAdapter = {
  async verify(request, config) {
    // Guardamos el body crudo: los routes de Next suelen leerlo antes que el adapter.
    await readRawBody(request).catch(() => "");
    const expected = text(config.verifyToken) || env.TELEGRAM_WEBHOOK_SECRET;
    const provided = request.headers.get("x-telegram-bot-api-secret-token") ?? "";
    if (!expected || !provided) return false;
    try {
      return safeEqual(provided, expected);
    } catch {
      return false;
    }
  },

  async parse(request): Promise<CanonicalMessage[]> {
    const payload = asRecord(await readJsonBody(request));
    const message = asRecord(payload.message);
    if (Object.keys(message).length === 0) return [];

    const from = asRecord(message.from);
    const chat = asRecord(message.chat);
    const messageId = text(field(message, "message_id"));
    const chatId = text(field(chat, "id"));
    const senderId = text(field(from, "id")) || chatId;
    const unixDate = integer(field(message, "date"));
    const occurredAt = unixDate > 0 ? new Date(unixDate * 1000).toISOString() : undefined;
    const body = text(field(message, "text")) || text(field(message, "caption"));

    return [
      CanonicalMessageSchema.parse({
        externalId: `telegram:${chatId}:${messageId}`,
        channel: "telegram",
        direction: "inbound",
        contact: {
          externalId: senderId,
          displayName:
            [text(field(from, "first_name")), text(field(from, "last_name"))]
              .filter(Boolean)
              .join(" ") || text(field(from, "username")),
        },
        conversationExternalId: chatId,
        text: body,
        metadata: {
          source: "telegram",
          chatId,
          messageId,
          username: text(field(from, "username")),
          updateId: text(field(payload, "update_id")),
        },
        ...(occurredAt ? { occurredAt } : {}),
      }),
    ];
  },
};

export const telegramOutbound: OutboundAdapter = {
  async send(config, recipient, body) {
    const botToken = text(config.botToken) || env.TELEGRAM_BOT_TOKEN;
    if (!botToken) throw new Error("TELEGRAM_BOT_TOKEN_MISSING");
    const response = await callBot(botToken, "sendMessage", {
      chat_id: recipient,
      text: body,
    });
    return { externalId: text(field(response, "message_id")) || randomUUID() };
  },
};

/**
 * Avisa a cada aprobador con botones Aprobar/Editar/Rechazar. El token viaja
 * en callback_data; en la BD solo guardamos su hash.
 */
export async function notifyTelegramApproval(
  approvalId: string,
  conversationId: string,
  proposalText: string,
  citations: string[],
  callbackToken: string = randomUUID(),
): Promise<void> {
  const config = await telegramConfig();
  const botToken = text(config.botToken) || env.TELEGRAM_BOT_TOKEN;
  if (!botToken) return;
  const approvers = await allowedApprovers(config);
  if (approvers.size === 0) return;

  const buttons = [
    { text: "Aprobar", callback_data: encodeCallbackData({ approvalId, action: "approve", token: callbackToken }) },
    { text: "Editar", callback_data: encodeCallbackData({ approvalId, action: "edit", token: callbackToken }) },
    { text: "Rechazar", callback_data: encodeCallbackData({ approvalId, action: "reject", token: callbackToken }) },
  ];
  const lines = [
    "Nueva propuesta de respuesta (aún no enviada)",
    `Conversación: ${conversationId}`,
    "",
    proposalText,
  ];
  if (citations.length > 0) lines.push("", `Fuentes: ${citations.join(" · ")}`);

  await Promise.allSettled(
    [...approvers].map((chatId) =>
      callBot(botToken, "sendMessage", {
        chat_id: chatId,
        text: lines.join("\n"),
        reply_markup: { inline_keyboard: [buttons] },
      }),
    ),
  );
}

/**
 * El estado del botón "Editar" vive en la base de datos, no en memoria: en
 * serverless el mensaje posterior puede caer en otra instancia.
 */
const EDIT_DEDUPE_PREFIX = "telegram:edit:";

async function savePendingEdit(chatId: string, approvalId: string, token: string): Promise<void> {
  const expiresAt = Date.now() + EDIT_TTL_MS;
  await db
    .insert(events)
    .values({
      workspaceId: (await getWorkspaceId()),
      type: "telegram.edit_pending",
      aggregateType: "approval",
      aggregateId: approvalId,
      source: "telegram",
      payload: { approvalId, token, expiresAt, chatId },
      dedupeKey: `${EDIT_DEDUPE_PREFIX}${chatId}`,
    })
    .onConflictDoUpdate({
      target: events.dedupeKey,
      set: { payload: { approvalId, token, expiresAt, chatId }, createdAt: new Date() },
    });
}

async function takePendingEdit(chatId: string): Promise<{ approvalId: string; token: string; expiresAt: number } | null> {
  const [row] = await db
    .select({ payload: events.payload })
    .from(events)
    .where(eq(events.dedupeKey, `${EDIT_DEDUPE_PREFIX}${chatId}`))
    .limit(1);
  if (!row) return null;
  await db.delete(events).where(eq(events.dedupeKey, `${EDIT_DEDUPE_PREFIX}${chatId}`));
  const payload = row.payload as Record<string, unknown>;
  const expiresAt = Number(payload.expiresAt);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null;
  return { approvalId: String(payload.approvalId), token: String(payload.token), expiresAt };
}

/** Idempotencia: un mismo approval nunca genera dos mensajes salientes. */
async function createOutboundForApproval(
  approval: Row,
  finalText: string,
  approverChatId: string,
): Promise<boolean> {
  const approvalId = text(field(approval, "id"));
  const aiActionId = text(field(approval, "aiActionId")) || undefined;

  if (aiActionId) {
    const [action] = await db
      .select({ outboundMessageId: aiActions.outboundMessageId })
      .from(aiActions)
      .where(eq(aiActions.id, aiActionId))
      .limit(1);
    if (action?.outboundMessageId) return false;
  }

  const outboundId = await createOutboundMessage({
    conversationId: text(field(approval, "conversationId")),
    channelId: text(field(approval, "channelId")),
    recipient: text(field(approval, "recipient")),
    body: finalText,
    authorType: "ai",
    status: "queued",
    idempotencyKey: `approval:${approvalId}`,
    ...(aiActionId ? { aiActionId } : {}),
  });

  publishEvent(SSE_EVENTS.CONVERSATION_UPDATED, {
    conversationId: text(field(approval, "conversationId")),
    messageId: outboundId.id,
    source: "telegram-approval",
  });
  await recordAudit("telegram", "approve", approvalId, { chatId: approverChatId });
  return true;
}

async function isHumanMode(approval: Row): Promise<boolean> {
  const [row] = await db
    .select({ mode: conversations.automationMode })
    .from(conversations)
    .where(eq(conversations.id, text(field(approval, "conversationId"))))
    .limit(1);
  return row?.mode === "human";
}

/** Aviso best-effort al aprobador; nunca rompe el webhook. */
async function tellApprover(chatId: string, message: string): Promise<void> {
  try {
    const botToken = text((await telegramConfig()).botToken) || env.TELEGRAM_BOT_TOKEN;
    if (botToken) await callBot(botToken, "sendMessage", { chat_id: chatId, text: message });
  } catch {
    // La UI sigue disponible.
  }
}

function isExpired(approval: Row): boolean {
  const expiresAt = asDate(field(approval, "expiresAt"));
  return !expiresAt || expiresAt.getTime() <= Date.now();
}

/** Callback de los botones del mensaje de aprobación. */
export async function handleTelegramCallback(callbackQuery: Record<string, unknown>): Promise<void> {
  const callbackId = text(field(callbackQuery, "id"));
  const from = asRecord(field(callbackQuery, "from"));
  const message = asRecord(field(callbackQuery, "message"));
  const chat = asRecord(field(message, "chat"));
  const chatId = text(field(chat, "id")) || text(field(from, "id"));
  const data = decodeCallbackData(text(field(callbackQuery, "data")));
  const config = await telegramConfig();

  const answer = async (answerText: string): Promise<void> => {
    try {
      const botToken = text(config.botToken) || env.TELEGRAM_BOT_TOKEN;
      if (botToken) await callBot(botToken, "answerCallbackQuery", { callback_query_id: callbackId, text: answerText });
    } catch {
      // Telegram reintenta el callback; nunca debemos romper el webhook por esto.
    }
  };

  if (!data) {
    await answer("Enlace inválido.");
    return;
  }
  if (!(await allowedApprovers(config)).has(chatId)) {
    await answer("No tienes permiso para aprobar.");
    return;
  }

  let approval: Row;
  try {
    approval = asRecord(await getApproval(data.approvalId));
  } catch {
    await answer("No se pudo leer la propuesta.");
    return;
  }
  if (!approval || Object.keys(approval).length === 0) {
    await answer("La propuesta ya no existe.");
    return;
  }
  const status = text(field(approval, "status"));
  if (status !== "pending") {
    await answer(
      status === "expired"
        ? "La propuesta expiró o la conversación pasó a modo humano."
        : "Esta propuesta ya fue decidida.",
    );
    return;
  }
  if (isExpired(approval)) {
    await answer("La propuesta expiró. Genera una nueva.");
    return;
  }

  const storedHash = await readTokenHash(data.approvalId);
  let tokenValid = false;
  try {
    tokenValid = Boolean(storedHash) && safeEqual(hashCallbackToken(data.token), storedHash);
  } catch {
    tokenValid = false;
  }
  if (!tokenValid) {
    await answer("Token inválido.");
    return;
  }
  // Rechazar siempre es seguro; aprobar o editar acabaría enviando una respuesta de IA.
  if (data.action !== "reject" && (await isHumanMode(approval))) {
    await answer("La conversación está en modo humano: no se puede aprobar la respuesta de IA.");
    return;
  }

  const finalText =
    text(field(approval, "editedText")) ||
    text(field(approval, "proposalText", "proposedText"));

  if (data.action === "reject") {
    // No pasamos approverAgentId: es FK a agent y el chat_id de Telegram no lo es.
    if (!(await decideApproval(data.approvalId, { status: "rejected" }))) {
      await answer("Esta propuesta ya fue decidida.");
      return;
    }
    await recordAudit("telegram", "reject", data.approvalId, { chatId });
    publishEvent(SSE_EVENTS.APPROVAL_DECIDED, {
      approvalId: data.approvalId,
      conversationId: text(field(approval, "conversationId")),
      status: "rejected",
    });
    await answer("Rechazado.");
    return;
  }

  if (data.action === "edit") {
    await savePendingEdit(chatId, data.approvalId, data.token);
    try {
      const botToken = text(config.botToken) || env.TELEGRAM_BOT_TOKEN;
      if (botToken) {
        await callBot(botToken, "sendMessage", {
          chat_id: chatId,
          text: "Escribe el texto final que quieres enviar. Usa la UI (/approvals) para una edición auditable.",
        });
      }
    } catch {
      // El aviso es best-effort; la UI sigue disponible.
    }
    await answer("Escribe el texto final.");
    return;
  }

  if (!(await decideApproval(data.approvalId, { status: "approved" }))) {
    await answer("Esta propuesta ya fue decidida.");
    return;
  }
  await createOutboundForApproval(approval, finalText, chatId);
  publishEvent(SSE_EVENTS.APPROVAL_DECIDED, {
    approvalId: data.approvalId,
    conversationId: text(field(approval, "conversationId")),
    status: "approved",
  });
  await answer("Aprobado. Quedó en cola de envío.");
}

/**
 * Procesa el mensaje posterior al botón "Editar". Devuelve true cuando el
 * mensaje se consumió como una edición; false cuando es un mensaje normal.
 */
export async function handleTelegramText(message: Record<string, unknown>): Promise<boolean> {
  const chat = asRecord(field(message, "chat"));
  const chatId = text(field(chat, "id"));
  const pending = await takePendingEdit(chatId);
  if (!pending) return false;

  const body = text(field(message, "text")).trim();
  if (!body) return true;

  let approval: Row;
  try {
    approval = asRecord(await getApproval(pending.approvalId));
  } catch {
    return true;
  }
  if (text(field(approval, "status")) !== "pending" || isExpired(approval)) {
    await tellApprover(chatId, "La propuesta ya no está vigente: tu texto no se envió.");
    return true;
  }
  const storedHash = await readTokenHash(pending.approvalId);
  let tokenValid = false;
  try {
    tokenValid = Boolean(storedHash) && safeEqual(hashCallbackToken(pending.token), storedHash);
  } catch {
    tokenValid = false;
  }
  if (!tokenValid) return true;
  if (await isHumanMode(approval)) {
    await tellApprover(chatId, "La conversación está en modo humano: tu texto no se envió. Responde desde la bandeja.");
    return true;
  }

  if (!(await decideApproval(pending.approvalId, { status: "approved", editedText: body }))) {
    await tellApprover(chatId, "Esta propuesta ya fue decidida: tu texto no se envió.");
    return true;
  }
  await createOutboundForApproval({ ...approval, editedText: body }, body, chatId);
  publishEvent(SSE_EVENTS.APPROVAL_DECIDED, {
    approvalId: pending.approvalId,
    conversationId: text(field(approval, "conversationId")),
    status: "approved",
    edited: true,
  });
  return true;
}
