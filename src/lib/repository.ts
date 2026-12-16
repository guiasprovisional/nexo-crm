/**
 * Capa de datos de Nexo. Toda la API y los adapters pasan por aquí:
 * la interfaz nunca ve filas crudas de Drizzle, solo los tipos de `contracts.ts`.
 */
import { randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  CHANNEL_META,
  CHANNEL_TYPES,
  CanonicalMessageSchema,
  ChannelTypeSchema,
  SSE_EVENTS,
  type ApprovalView,
  type CanonicalMessage,
  type ChannelType,
  type ChannelView,
  type ContactView,
  type ConversationStatus,
  type ConversationView,
  type MessageView,
  type Priority,
  type StatsView,
} from "@/lib/contracts";
import type { Channel, Contact, Conversation } from "@/db/schema";
import {
  agents,
  aiActions,
  approvals,
  auditLogs,
  channels,
  contacts,
  conversationLabels,
  conversations,
  labels,
  messages,
  outboundMessages,
  workspaces,
} from "@/db/schema";
import { decryptConfig, encryptConfig, isMaskedSecret } from "@/lib/crypto";
import { db } from "@/lib/db";
import { classifyByRules, classifyText, type Classification } from "@/lib/ai-classify";
import { CRM_INTENTS, type CrmIntent } from "@/lib/insights";
import { publishEvent } from "@/lib/events";
import { enqueueAutomationEvent, getAutomationMode } from "@/lib/crm";

// ---------------------------------------------------------------------------
// Validaciones y conversiones (nunca `any`)
// ---------------------------------------------------------------------------

const STATUS_VALUES = ["open", "pending", "resolved"] as const;
const PRIORITY_VALUES = ["low", "normal", "high", "urgent"] as const;
const APPROVAL_STATUS_VALUES = ["pending", "approved", "rejected", "expired"] as const;
const SENDER_TYPE_VALUES = ["contact", "agent", "bot"] as const;

const AttachmentListSchema = z.array(z.object({ url: z.string(), mime: z.string(), name: z.string().optional() }));
const CitationListSchema = z.array(z.object({ title: z.string(), url: z.string().optional() }));
const RecordSchema = z.record(z.string(), z.unknown());

function asStatus(value: string): ConversationStatus {
  return STATUS_VALUES.includes(value as ConversationStatus) ? (value as ConversationStatus) : "open";
}

function asPriority(value: string): Priority {
  return PRIORITY_VALUES.includes(value as Priority) ? (value as Priority) : "normal";
}

function asApprovalStatus(value: string): ApprovalView["status"] {
  return APPROVAL_STATUS_VALUES.includes(value as ApprovalView["status"])
    ? (value as ApprovalView["status"])
    : "pending";
}

function asSenderType(value: string): MessageView["senderType"] {
  return SENDER_TYPE_VALUES.includes(value as MessageView["senderType"])
    ? (value as MessageView["senderType"])
    : "contact";
}

function asChannelType(value: string): ChannelType {
  const parsed = ChannelTypeSchema.safeParse(value);
  return parsed.success ? parsed.data : "web";
}

function parseAttachments(value: unknown): MessageView["attachments"] {
  const parsed = AttachmentListSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}

function parseCitations(value: unknown): ApprovalView["citations"] {
  const parsed = CitationListSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}

function parseRecord(value: unknown): Record<string, unknown> {
  const parsed = RecordSchema.safeParse(value);
  return parsed.success ? parsed.data : {};
}

function clampLimit(value: number | undefined, fallback: number, max = 200): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(Math.trunc(value), max));
}

/** El seed crea un único workspace; todas las consultas se aíslan con él. */
export async function getWorkspaceId(): Promise<string> {
  const [ws] = await db.select({ id: workspaces.id }).from(workspaces).orderBy(asc(workspaces.createdAt)).limit(1);
  if (!ws) throw new Error("No existe un workspace configurado. Ejecuta el seed primero.");
  return ws.id;
}

// ---------------------------------------------------------------------------
// Conversaciones
// ---------------------------------------------------------------------------

const conversationSelection = {
  conversation: conversations,
  contactName: contacts.displayName,
  channelType: channels.type,
  assigneeName: agents.displayName,
};

type ConversationRow = {
  conversation: Conversation;
  contactName: string;
  channelType: string;
  assigneeName: string | null;
};

async function labelsForConversationIds(ids: string[]): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  if (ids.length === 0) return result;
  const rows = await db
    .select({ conversationId: conversationLabels.conversationId, name: labels.name })
    .from(conversationLabels)
    .innerJoin(labels, eq(conversationLabels.labelId, labels.id))
    .where(inArray(conversationLabels.conversationId, ids))
    .orderBy(asc(labels.name));
  for (const row of rows) {
    const current = result.get(row.conversationId) ?? [];
    current.push(row.name);
    result.set(row.conversationId, current);
  }
  return result;
}

function toConversationView(row: ConversationRow, labelNames: string[]): ConversationView {
  return {
    id: row.conversation.id,
    contactName: row.contactName,
    contactId: row.conversation.contactId,
    channelId: row.conversation.channelId,
    channel: asChannelType(row.channelType),
    subject: row.conversation.subject,
    status: asStatus(row.conversation.status),
    priority: asPriority(row.conversation.priority),
    assigneeName: row.assigneeName,
    assigneeAgentId: row.conversation.assigneeAgentId,
    automationMode: row.conversation.automationMode === "human" ? "human" : "automatic",
    labels: labelNames,
    lastMessage: row.conversation.lastMessage ?? "",
    lastMessageAt: row.conversation.lastMessageAt.toISOString(),
    unread: row.conversation.unread,
    slaDueAt: row.conversation.slaDueAt?.toISOString() ?? null,
  };
}

export async function listConversations(filter?: {
  status?: string;
  channel?: string;
  limit?: number;
  /** Nombre exacto de etiqueta (join conversationLabels + labels). */
  label?: string;
  /** Categoría CRM 3.0: equivale al label `intencion:<intent>`; se ignora si no es una de las 5. */
  intent?: string;
}): Promise<ConversationView[]> {
  const conditions: SQL[] = [];
  if (filter?.status) conditions.push(eq(conversations.status, filter.status));
  if (filter?.channel) conditions.push(eq(channels.type, filter.channel));

  const validIntent = filter?.intent && (CRM_INTENTS as readonly string[]).includes(filter.intent)
    ? (filter.intent as CrmIntent)
    : undefined;
  const labelName = validIntent ? `intencion:${validIntent}` : filter?.label;
  if (labelName) {
    const [labelRow] = await db.select({ id: labels.id }).from(labels).where(eq(labels.name, labelName)).limit(1);
    if (!labelRow) return [];
    conditions.push(
      inArray(
        conversations.id,
        db
          .select({ conversationId: conversationLabels.conversationId })
          .from(conversationLabels)
          .where(eq(conversationLabels.labelId, labelRow.id)),
      ),
    );
  }

  const rows = await db
    .select(conversationSelection)
    .from(conversations)
    .innerJoin(contacts, eq(conversations.contactId, contacts.id))
    .innerJoin(channels, eq(conversations.channelId, channels.id))
    .leftJoin(agents, eq(conversations.assigneeAgentId, agents.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(conversations.lastMessageAt))
    .limit(clampLimit(filter?.limit, 50));

  const labelsByConversation = await labelsForConversationIds(rows.map((row) => row.conversation.id));
  return rows.map((row) => toConversationView(row, labelsByConversation.get(row.conversation.id) ?? []));
}

export async function getConversation(id: string): Promise<(ConversationView & { contactName: string }) | null> {
  const [row] = await db
    .select(conversationSelection)
    .from(conversations)
    .innerJoin(contacts, eq(conversations.contactId, contacts.id))
    .innerJoin(channels, eq(conversations.channelId, channels.id))
    .leftJoin(agents, eq(conversations.assigneeAgentId, agents.id))
    .where(eq(conversations.id, id))
    .limit(1);
  if (!row) return null;
  const labelMap = await labelsForConversationIds([id]);
  const view = toConversationView(row, labelMap.get(id) ?? []);
  return { ...view, contactName: row.contactName };
}

export async function getConversationMessages(id: string): Promise<MessageView[]> {
  const rows = await db
    .select({ message: messages, agentName: agents.displayName })
    .from(messages)
    .leftJoin(agents, eq(messages.senderAgentId, agents.id))
    .where(eq(messages.conversationId, id))
    .orderBy(asc(messages.createdAt));

  return rows.map(({ message, agentName }) => {
    const senderType = asSenderType(message.senderType);
    const fallback = senderType === "bot" ? "Nexo AI" : senderType === "agent" ? "Agente" : "Contacto";
    return {
      id: message.id,
      conversationId: message.conversationId,
      direction: message.direction === "outbound" ? "outbound" : "inbound",
      senderType,
      senderName: message.senderName ?? agentName ?? fallback,
      text: message.bodyText ?? "",
      attachments: parseAttachments(message.attachments),
      createdAt: (message.occurredAt ?? message.createdAt).toISOString(),
    };
  });
}

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Ids de las etiquetas, creando las que falten sin chocar con otra petición simultánea. */
async function ensureLabelIds(tx: Transaction, workspaceId: string, names: string[]): Promise<string[]> {
  const ids: string[] = [];
  // Orden estable: evita interbloqueos entre transacciones que crean las mismas etiquetas.
  for (const name of [...names].sort()) {
    const [created] = await tx
      .insert(labels)
      .values({ workspaceId, name })
      .onConflictDoNothing()
      .returning({ id: labels.id });
    if (created) {
      ids.push(created.id);
      continue;
    }
    const [existing] = await tx
      .select({ id: labels.id })
      .from(labels)
      .where(and(eq(labels.workspaceId, workspaceId), eq(labels.name, name)))
      .limit(1);
    if (!existing) throw new Error("No se pudo guardar la etiqueta");
    ids.push(existing.id);
  }
  return ids;
}

/** Reemplazo pedido por un agente: si algo falla, la transacción conserva las etiquetas anteriores. */
async function replaceConversationLabels(conversationId: string, names: string[]): Promise<void> {
  const workspaceId = await getWorkspaceId();
  const uniqueNames = [...new Set(names.map((name) => name.trim()).filter(Boolean))];
  await db.transaction(async (tx) => {
    const labelIds = await ensureLabelIds(tx, workspaceId, uniqueNames);
    await tx.delete(conversationLabels).where(eq(conversationLabels.conversationId, conversationId));
    if (labelIds.length === 0) return;
    await tx
      .insert(conversationLabels)
      .values(labelIds.map((labelId) => ({ conversationId, labelId })))
      .onConflictDoNothing();
  });
}

/** Etiquetado automático: solo sustituye la categoría `intencion:*` anterior; no toca las demás. */
async function setIntentLabels(conversationId: string, intent: CrmIntent, followUp: boolean): Promise<void> {
  const workspaceId = await getWorkspaceId();
  const names = [`intencion:${intent}`, ...(followUp ? ["atencion-humana"] : [])];
  const staleNames = CRM_INTENTS.filter((other) => other !== intent).map((other) => `intencion:${other}`);
  await db.transaction(async (tx) => {
    const labelIds = await ensureLabelIds(tx, workspaceId, names);
    const stale = await tx
      .select({ id: labels.id })
      .from(labels)
      .where(and(eq(labels.workspaceId, workspaceId), inArray(labels.name, staleNames)));
    if (stale.length > 0) {
      await tx.delete(conversationLabels).where(
        and(
          eq(conversationLabels.conversationId, conversationId),
          inArray(conversationLabels.labelId, stale.map((row) => row.id)),
        ),
      );
    }
    await tx
      .insert(conversationLabels)
      .values(labelIds.map((labelId) => ({ conversationId, labelId })))
      .onConflictDoNothing();
  });
}

export async function updateConversation(
  id: string,
  patch: {
    status?: "open" | "pending" | "resolved";
    priority?: "low" | "normal" | "high" | "urgent";
    assigneeAgentId?: string | null;
    automationMode?: "automatic" | "human";
    labels?: string[];
  },
): Promise<boolean> {
  const set: Partial<typeof conversations.$inferInsert> = { updatedAt: new Date() };
  if (patch.status !== undefined) {
    set.status = patch.status;
    set.resolvedAt = patch.status === "resolved" ? new Date() : null;
  }
  if (patch.priority !== undefined) set.priority = patch.priority;
  if (patch.assigneeAgentId !== undefined) set.assigneeAgentId = patch.assigneeAgentId;
  if (patch.automationMode !== undefined) set.automationMode = patch.automationMode;
  const [updated] = await db
    .update(conversations)
    .set(set)
    .where(eq(conversations.id, id))
    .returning({ id: conversations.id });
  if (!updated) return false;
  if (patch.labels !== undefined) await replaceConversationLabels(id, patch.labels);
  publishEvent(SSE_EVENTS.CONVERSATION_UPDATED, { id, patch });
  return true;
}

// ---------------------------------------------------------------------------
// Contactos
// ---------------------------------------------------------------------------

function toContactView(contact: Contact, conversationCount: number): ContactView {
  return {
    id: contact.id,
    displayName: contact.displayName,
    email: contact.email,
    phone: contact.phone,
    lifecycleStage: contact.lifecycleStage,
    attributes: parseRecord(contact.attributes),
    conversationCount,
    createdAt: contact.createdAt.toISOString(),
  };
}

const conversationCounts = db
  .select({ contactId: conversations.contactId, total: count().as("total") })
  .from(conversations)
  .groupBy(conversations.contactId)
  .as("conversation_counts");

export async function listContacts(limit = 50): Promise<ContactView[]> {
  const rows = await db
    .select({ contact: contacts, total: conversationCounts.total })
    .from(contacts)
    .leftJoin(conversationCounts, eq(contacts.id, conversationCounts.contactId))
    .orderBy(desc(contacts.createdAt))
    .limit(clampLimit(limit, 50));
  return rows.map(({ contact, total }) => toContactView(contact, total ?? 0));
}

export async function getContact(id: string): Promise<ContactView | null> {
  const [row] = await db
    .select({ contact: contacts, total: conversationCounts.total })
    .from(contacts)
    .leftJoin(conversationCounts, eq(contacts.id, conversationCounts.contactId))
    .where(eq(contacts.id, id))
    .limit(1);
  return row ? toContactView(row.contact, row.total ?? 0) : null;
}

export async function updateContact(
  id: string,
  patch: Partial<{
    displayName: string;
    email: string | null;
    phone: string;
    lifecycleStage: string;
    attributes: Record<string, unknown>;
  }>,
): Promise<void> {
  const set: Partial<typeof contacts.$inferInsert> = { updatedAt: new Date() };
  if (patch.displayName !== undefined) set.displayName = patch.displayName;
  if (patch.email !== undefined) set.email = patch.email;
  if (patch.phone !== undefined) set.phone = patch.phone;
  if (patch.lifecycleStage !== undefined) set.lifecycleStage = patch.lifecycleStage;
  if (patch.attributes !== undefined) {
    // Fusionamos para que actualizar un atributo no borre los demás.
    const [current] = await db.select({ attributes: contacts.attributes }).from(contacts).where(eq(contacts.id, id)).limit(1);
    set.attributes = { ...parseRecord(current?.attributes), ...patch.attributes };
  }
  await db.update(contacts).set(set).where(eq(contacts.id, id));
}

// ---------------------------------------------------------------------------
// Aprobaciones
// ---------------------------------------------------------------------------

const approvalSelection = {
  approval: approvals,
  conversationChannelId: conversations.channelId,
  channelType: channels.type,
  model: aiActions.model,
  citations: aiActions.citations,
};

type ApprovalRow = {
  approval: typeof approvals.$inferSelect;
  conversationChannelId: string;
  channelType: string;
  model: string | null;
  citations: unknown;
};

function toApprovalView(row: ApprovalRow): ApprovalView {
  return {
    id: row.approval.id,
    conversationId: row.approval.conversationId,
    channelId: row.approval.channelId ?? row.conversationChannelId,
    recipient: row.approval.recipient,
    aiActionId: row.approval.aiActionId ?? null,
    proposalText: row.approval.proposedText,
    editedText: row.approval.editedText,
    status: asApprovalStatus(row.approval.status),
    channel: asChannelType(row.channelType),
    model: row.model ?? null,
    citations: parseCitations(row.citations),
    expiresAt: row.approval.expiresAt.toISOString(),
    createdAt: row.approval.createdAt.toISOString(),
  };
}

function approvalQuery() {
  return db
    .select(approvalSelection)
    .from(approvals)
    .innerJoin(conversations, eq(approvals.conversationId, conversations.id))
    .innerJoin(channels, eq(conversations.channelId, channels.id))
    .leftJoin(aiActions, eq(approvals.aiActionId, aiActions.id));
}

export async function listApprovals(status?: string): Promise<ApprovalView[]> {
  const rows = await approvalQuery()
    .where(status ? eq(approvals.status, status) : undefined)
    .orderBy(desc(approvals.createdAt));
  return rows.map(toApprovalView);
}

export async function getApproval(id: string): Promise<ApprovalView | null> {
  const [row] = await approvalQuery().where(eq(approvals.id, id)).limit(1);
  return row ? toApprovalView(row) : null;
}

export async function createApproval(input: {
  actionType: string;
  resourceId: string;
  proposedText: string;
  expiresAt: Date;
  callbackTokenHash: string;
  channelId?: string;
  recipient?: string;
  aiActionId?: string | null;
}): Promise<string> {
  const workspaceId = await getWorkspaceId();

  // `resourceId` puede ser la conversación o la acción de IA: resolvemos ambos casos.
  let conversationId = input.resourceId;
  let aiActionId: string | null = input.aiActionId ?? null;
  let channelId: string | null = input.channelId ?? null;
  let recipient = input.recipient ?? "";

  const [directConversation] = await db
    .select({ id: conversations.id, channelId: conversations.channelId })
    .from(conversations)
    .where(eq(conversations.id, input.resourceId))
    .limit(1);
  if (directConversation) {
    conversationId = directConversation.id;
    channelId ??= directConversation.channelId;
  } else {
    const candidateActionId = aiActionId ?? input.resourceId;
    const [action] = candidateActionId
      ? await db
          .select({ id: aiActions.id, conversationId: aiActions.conversationId })
          .from(aiActions)
          .where(eq(aiActions.id, candidateActionId))
          .limit(1)
      : [];
    if (action) {
      aiActionId = action.id;
      conversationId = action.conversationId;
      const [conv] = await db
        .select({ channelId: conversations.channelId })
        .from(conversations)
        .where(eq(conversations.id, conversationId))
        .limit(1);
      channelId ??= conv?.channelId ?? null;
    }
  }

  if (!recipient) {
    const [contact] = await db
      .select({
        email: contacts.email,
        phone: contacts.phone,
        externalId: contacts.externalId,
        conversationExternalId: conversations.externalId,
        channelType: channels.type,
      })
      .from(conversations)
      .innerJoin(contacts, eq(conversations.contactId, contacts.id))
      .innerJoin(channels, eq(conversations.channelId, channels.id))
      .where(eq(conversations.id, conversationId))
      .limit(1);
    // Telegram necesita el chat_id, no el user_id del contacto.
    recipient =
      // El correo solo es destino en el canal de correo: en WhatsApp, Instagram o
      // web un contacto con email recibiría la respuesta en la dirección equivocada.
      (contact?.channelType === "email" ? contact.email : null) ||
      contact?.conversationExternalId ||
      contact?.externalId ||
      contact?.phone ||
      "";
  }

  const [created] = await db
    .insert(approvals)
    .values({
      workspaceId,
      conversationId,
      channelId,
      recipient,
      aiActionId,
      actionType: input.actionType,
      resourceId: input.resourceId,
      proposedText: input.proposedText,
      status: "pending",
      callbackTokenHash: input.callbackTokenHash,
      expiresAt: input.expiresAt,
    })
    .returning({ id: approvals.id });

  if (aiActionId) {
    await db.update(aiActions).set({ approvalId: created.id }).where(eq(aiActions.id, aiActionId));
  }
  publishEvent(SSE_EVENTS.APPROVAL_CREATED, {
    id: created.id,
    conversationId,
    channelId,
    recipient,
    actionType: input.actionType,
  });
  return created.id;
}

export async function decideApproval(
  id: string,
  decision: {
    status: "approved" | "rejected" | "expired";
    approverAgentId?: string;
    editedText?: string;
  },
): Promise<boolean> {
  // Guardia atómica: solo quien gana el UPDATE de `pending` puede crear la salida.
  const [updated] = await db
    .update(approvals)
    .set({
      status: decision.status,
      approverAgentId: decision.approverAgentId ?? null,
      editedText: decision.editedText ?? null,
      decidedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(and(eq(approvals.id, id), eq(approvals.status, "pending")))
    .returning({ id: approvals.id });
  if (!updated) return false;
  publishEvent(SSE_EVENTS.APPROVAL_DECIDED, { id, status: decision.status });
  return true;
}

// ---------------------------------------------------------------------------
// Canales
// ---------------------------------------------------------------------------

export async function listChannels(appUrl: string): Promise<ChannelView[]> {
  const rows = await db.select().from(channels);
  const byType = new Map<string, Channel>();
  for (const row of rows) byType.set(row.type, row);
  const baseUrl = appUrl.replace(/\/+$/, "");

  return CHANNEL_TYPES.map((type) => {
    const meta = CHANNEL_META[type];
    const existing = byType.get(type);
    let config: Record<string, unknown> = {};
    if (existing) {
      try {
        config = parseRecord(decryptConfig<unknown>(existing.encryptedConfig));
      } catch {
        config = {};
      }
    }
    return {
      type,
      label: meta.label,
      description: meta.description,
      enabled: existing?.enabled ?? false,
      webhookUrl: meta.webhookPath ? `${baseUrl}${meta.webhookPath}` : null,
      fields: meta.fields.map((field) => {
        const value = config[field.key];
        return {
          ...field,
          // Los secretos nunca salen de aquí: solo la máscara.
          value: field.secret && value ? "••••••" : value == null ? "" : String(value),
        };
      }),
    };
  });
}

export async function getChannelConfig(type: string): Promise<{ id: string; config: Record<string, unknown> } | null> {
  const [row] = await db.select().from(channels).where(eq(channels.type, type)).limit(1);
  if (!row) return null;
  try {
    return { id: row.id, config: parseRecord(decryptConfig<unknown>(row.encryptedConfig)) };
  } catch {
    return { id: row.id, config: {} };
  }
}

function externalIdFromConfig(config: Record<string, unknown>): string {
  for (const key of ["botToken", "phoneNumberId", "businessAccountId", "appId", "imapUser"]) {
    const value = config[key];
    // Del token del bot solo se guarda su id público (antes de ":"), nunca el secreto.
    if (typeof value === "string" && value) return (key === "botToken" ? value.split(":")[0]! : value).slice(0, 120);
  }
  return "";
}

export async function upsertChannel(type: string, config: Record<string, unknown>): Promise<void> {
  const workspaceId = await getWorkspaceId();
  const incoming = parseRecord(config);
  const [existing] = await db.select().from(channels).where(eq(channels.type, type)).limit(1);

  if (!existing) {
    await db.insert(channels).values({
      workspaceId,
      type,
      externalIdentifier: externalIdFromConfig(incoming),
      encryptedConfig: encryptConfig(incoming),
      enabled: true,
    });
    return;
  }

  let previous: Record<string, unknown> = {};
  try {
    previous = parseRecord(decryptConfig<unknown>(existing.encryptedConfig));
  } catch {
    // Si el ciphertext está corrupto, partimos de una configuración vacía.
  }

  const merged = { ...previous };
  for (const [key, value] of Object.entries(incoming)) {
    // La UI reenvía '••••••' cuando el usuario no tocó el secreto: conservamos el anterior.
    if (isMaskedSecret(value) && typeof previous[key] === "string") continue;
    merged[key] = value;
  }

  await db
    .update(channels)
    .set({
      encryptedConfig: encryptConfig(merged),
      externalIdentifier: externalIdFromConfig(merged) || existing.externalIdentifier,
      updatedAt: new Date(),
    })
    .where(eq(channels.id, existing.id));
}

// ---------------------------------------------------------------------------
// Estadísticas
// ---------------------------------------------------------------------------

export async function getStats(): Promise<StatsView> {
  const workspaceId = await getWorkspaceId();
  const statusRows = await db
    .select({ status: conversations.status, total: count() })
    .from(conversations)
    .where(eq(conversations.workspaceId, workspaceId))
    .groupBy(conversations.status);
  const totals = new Map(statusRows.map((row) => [row.status, row.total]));

  const startOfToday = new Date();
  startOfToday.setUTCHours(0, 0, 0, 0);
  const [messageRow] = await db
    .select({ total: count() })
    .from(messages)
    .where(and(eq(messages.workspaceId, workspaceId), gte(messages.createdAt, startOfToday)));
  const [approvalRow] = await db
    .select({ total: count() })
    .from(approvals)
    .where(and(eq(approvals.workspaceId, workspaceId), eq(approvals.status, "pending")));
  const [responseRow] = await db
    .select({
      // avg() de PostgreSQL devuelve numeric, que postgres.js entrega como string.
      avg: sql<string | null>`avg(extract(epoch from (${conversations.firstResponseAt} - ${conversations.createdAt})) / 60)`,
    })
    .from(conversations)
    .where(and(eq(conversations.workspaceId, workspaceId), isNotNull(conversations.firstResponseAt)));

  // CRM 3.0: total = open + pending + resolved.
  const total = (totals.get("open") ?? 0) + (totals.get("pending") ?? 0) + (totals.get("resolved") ?? 0);

  // CRM 3.0: aiResolved = conversaciones resolved con al menos un outbound senderType="bot".
  const [aiResolvedRow] = await db
    .select({ total: sql<number>`count(distinct ${conversations.id})` })
    .from(conversations)
    .innerJoin(messages, eq(messages.conversationId, conversations.id))
    .where(
      and(
        eq(conversations.workspaceId, workspaceId),
        eq(conversations.status, "resolved"),
        eq(messages.direction, "outbound"),
        eq(messages.senderType, "bot"),
      ),
    );

  // CRM 3.0: transferredHuman = automationMode="human" (cualquier estado).
  const [transferredRow] = await db
    .select({ total: count() })
    .from(conversations)
    .where(and(eq(conversations.workspaceId, workspaceId), eq(conversations.automationMode, "human")));

  // CRM 3.0: pendingHuman = automationMode="human" AND status!="resolved".
  const [pendingHumanRow] = await db
    .select({ total: count() })
    .from(conversations)
    .where(
      and(
        eq(conversations.workspaceId, workspaceId),
        eq(conversations.automationMode, "human"),
        ne(conversations.status, "resolved"),
      ),
    );

  // CRM 3.0: intents = conteo por categoría desde labels `intencion:*`
  // (claves solo categorías con >0; si una conversación no tiene label, no cuenta).
  const intentRows = await db
    .select({ name: labels.name, total: sql<number>`count(distinct ${conversationLabels.conversationId})` })
    .from(conversationLabels)
    .innerJoin(labels, eq(conversationLabels.labelId, labels.id))
    .innerJoin(conversations, eq(conversationLabels.conversationId, conversations.id))
    .where(and(eq(conversations.workspaceId, workspaceId), eq(labels.workspaceId, workspaceId)))
    .groupBy(labels.name);
  const intents: Record<string, number> = {};
  for (const row of intentRows) {
    if (!row.name.startsWith("intencion:")) continue;
    const category = row.name.slice("intencion:".length);
    if (!(CRM_INTENTS as readonly string[]).includes(category)) continue;
    const value = Number(row.total) || 0;
    if (value > 0) intents[category] = value;
  }

  const rawAvg = responseRow?.avg == null ? Number.NaN : Number(responseRow.avg);
  return {
    open: totals.get("open") ?? 0,
    pending: totals.get("pending") ?? 0,
    resolved: totals.get("resolved") ?? 0,
    messagesToday: messageRow?.total ?? 0,
    pendingApprovals: approvalRow?.total ?? 0,
    avgFirstResponseMin: Number.isFinite(rawAvg) ? Math.round(rawAvg * 10) / 10 : null,
    total,
    aiResolved: Number(aiResolvedRow?.total) || 0,
    transferredHuman: Number(transferredRow?.total) || 0,
    pendingHuman: Number(pendingHumanRow?.total) || 0,
    intents,
  };
}

// ---------------------------------------------------------------------------
// Clasificación (reglas + IA gratuita)
// ---------------------------------------------------------------------------

const BATCH_SIZE = 20;
// Con 8 s como máximo por mensaje, el lote termina antes de los 60 s de la ruta.
const BATCH_BUDGET_MS = 45_000;

function logClassificationError(step: string, conversationId: string, error: unknown): void {
  // Sin el error completo: Drizzle incluye la consulta y sus parámetros (datos de clientes).
  const code = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
  console.error(`[clasificación] ${step}`, conversationId, typeof code === "string" ? code : "");
}

/** Solo escala a humano: la clasificación nunca devuelve una conversación a modo automático. */
async function pauseBot(conversationId: string): Promise<void> {
  try {
    await db
      .update(conversations)
      .set({
        automationMode: "human",
        // Subir a high solo desde low/normal: nunca bajar urgent/high.
        priority: sql<string>`case when ${conversations.priority} in ('low', 'normal') then 'high' else ${conversations.priority} end`,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, conversationId));
  } catch (error) {
    // No se rechaza el mensaje (Telegram no lo reenviaría), pero queda constancia.
    logClassificationError("No se pudo pausar el bot", conversationId, error);
  }
}

/** Etiquetas y procedencia. Si las etiquetas fallan no se marca, y el lote lo reintenta. */
async function saveClassification(
  conversationId: string,
  messageId: string,
  metadata: Record<string, unknown>,
  result: Classification,
  followUp: boolean,
): Promise<boolean> {
  try {
    await setIntentLabels(conversationId, result.intent, followUp);
    await db
      .update(messages)
      .set({ metadata: { ...metadata, classification: result } })
      .where(eq(messages.id, messageId));
    return true;
  } catch (error) {
    logClassificationError("No se pudo guardar", conversationId, error);
    return false;
  }
}

/** Conversaciones con clasificación de IA frente a las clasificadas solo por reglas. */
export async function getClassificationCounts(): Promise<{ ai: number; rules: number }> {
  const workspaceId = await getWorkspaceId();
  const rows = await db
    .select({ ai: sql<boolean>`bool_or(${messages.metadata}->'classification'->>'source' = 'ia')` })
    .from(messages)
    .where(and(eq(messages.workspaceId, workspaceId), sql`${messages.metadata}->'classification' is not null`))
    .groupBy(messages.conversationId);
  const ai = rows.filter((row) => row.ai === true).length;
  return { ai, rules: rows.length - ai };
}

/** Clasifica un lote pequeño de conversaciones que aún no tienen clasificación de IA. */
export async function classifyPendingConversations(): Promise<{ processed: number; ai: number; rules: number }> {
  const workspaceId = await getWorkspaceId();
  const hasText = sql`btrim(coalesce(${messages.bodyText}, '')) <> ''`;
  const pending = await db
    .select({ id: conversations.id, status: conversations.status })
    .from(conversations)
    .where(
      and(
        eq(conversations.workspaceId, workspaceId),
        sql`exists (select 1 from ${messages} where ${messages.conversationId} = ${conversations.id} and ${messages.direction} = 'inbound' and ${hasText})`,
        sql`not exists (select 1 from ${messages} where ${messages.conversationId} = ${conversations.id} and ${messages.metadata}->'classification'->>'source' = 'ia')`,
      ),
    )
    .orderBy(desc(conversations.lastMessageAt))
    .limit(BATCH_SIZE);

  const totals = { processed: 0, ai: 0, rules: 0 };
  const deadline = Date.now() + BATCH_BUDGET_MS;
  let failures = 0;
  for (const conversation of pending) {
    if (Date.now() > deadline) break;
    const [inbound] = await db
      .select({ id: messages.id, text: messages.bodyText, metadata: messages.metadata })
      .from(messages)
      .where(and(eq(messages.conversationId, conversation.id), eq(messages.direction, "inbound"), hasText))
      .orderBy(desc(messages.createdAt))
      .limit(1);
    if (!inbound) continue;

    // Cuota agotada o servicio caído: tras dos fallos seguidos se sigue solo con reglas.
    const text = inbound.text ?? "";
    const result = failures < 2 ? await classifyText(text) : classifyByRules(text);
    failures = result.source === "ia" ? 0 : failures + 1;

    const open = conversation.status !== "resolved";
    if (result.needsHuman && open) {
      const [last] = await db
        .select({ id: messages.id })
        .from(messages)
        .where(eq(messages.conversationId, conversation.id))
        .orderBy(desc(messages.createdAt))
        .limit(1);
      // Solo se pausa si sigue sin respuesta: no se deshace lo que un agente ya atendió.
      if (last?.id === inbound.id) await pauseBot(conversation.id);
    }
    const followUp = open && (result.needsHuman || result.segment === "pendiente_seguimiento");
    if (!(await saveClassification(conversation.id, inbound.id, parseRecord(inbound.metadata), result, followUp))) {
      continue;
    }
    totals.processed += 1;
    totals[result.source === "ia" ? "ai" : "rules"] += 1;
  }
  return totals;
}

// ---------------------------------------------------------------------------
// Ingesta de mensajes canónicos
// ---------------------------------------------------------------------------

async function resolveChannelForIngest(message: CanonicalMessage, workspaceId: string): Promise<Channel> {
  if (message.channelId) {
    const [byId] = await db.select().from(channels).where(eq(channels.id, message.channelId)).limit(1);
    if (byId) return byId;
  }
  const [existing] = await db
    .select()
    .from(channels)
    .where(and(eq(channels.workspaceId, workspaceId), eq(channels.type, message.channel)))
    .limit(1);
  if (existing) return existing;

  const [created] = await db
    .insert(channels)
    .values({ workspaceId, type: message.channel, externalIdentifier: "", encryptedConfig: encryptConfig({}), enabled: true })
    .onConflictDoNothing()
    .returning();
  if (created) return created;
  const [fallback] = await db
    .select()
    .from(channels)
    .where(and(eq(channels.workspaceId, workspaceId), eq(channels.type, message.channel)))
    .limit(1);
  if (!fallback) throw new Error("No se pudo resolver el canal del mensaje");
  return fallback;
}

/**
 * `externalId` de un visitante del widget. Va en el espacio `web:` para que un id anónimo
 * nunca alcance contactos de Telegram, WhatsApp u otro canal. Los contactos anteriores sin
 * prefijo se conservan solo si todas sus conversaciones son web.
 */
export async function resolveWebContactExternalId(visitorId: string): Promise<string> {
  const workspaceId = await getWorkspaceId();
  const rows = await db
    .select({ channelType: channels.type })
    .from(contacts)
    .innerJoin(conversations, eq(conversations.contactId, contacts.id))
    .innerJoin(channels, eq(conversations.channelId, channels.id))
    .where(and(eq(contacts.workspaceId, workspaceId), eq(contacts.externalId, visitorId)));
  const isLegacyWeb = rows.length > 0 && rows.every((row) => row.channelType === "web");
  return isLegacyWeb ? visitorId : `web:${visitorId}`;
}

async function resolveContactForIngest(message: CanonicalMessage, workspaceId: string, at: Date): Promise<Contact> {
  const condition = and(
    eq(contacts.workspaceId, workspaceId),
    eq(contacts.externalId, message.contact.externalId),
  );
  const [existing] = await db.select().from(contacts).where(condition).limit(1);
  if (existing) {
    const patch: Partial<typeof contacts.$inferInsert> = { lastSeenAt: at, updatedAt: new Date() };
    if (message.contact.displayName) patch.displayName = message.contact.displayName;
    if (message.contact.email) patch.email = message.contact.email;
    if (message.contact.phone) patch.phone = message.contact.phone;
    if (message.contact.avatarUrl) patch.avatarUrl = message.contact.avatarUrl;
    await db.update(contacts).set(patch).where(eq(contacts.id, existing.id));
    const [refreshed] = await db.select().from(contacts).where(eq(contacts.id, existing.id)).limit(1);
    if (!refreshed) throw new Error("No se pudo refrescar el contacto");
    return refreshed;
  }

  const [created] = await db
    .insert(contacts)
    .values({
      workspaceId,
      externalId: message.contact.externalId,
      displayName: message.contact.displayName ?? message.contact.externalId,
      email: message.contact.email ?? null,
      phone: message.contact.phone ?? null,
      avatarUrl: message.contact.avatarUrl ?? null,
      lastSeenAt: at,
    })
    .onConflictDoNothing()
    .returning();
  if (created) return created;
  const [found] = await db.select().from(contacts).where(condition).limit(1);
  if (!found) throw new Error("No se pudo resolver el contacto del mensaje");
  return found;
}

async function resolveConversationForIngest(
  message: CanonicalMessage,
  workspaceId: string,
  contactId: string,
  channelId: string,
  at: Date,
): Promise<{ id: string; created: boolean }> {
  let existing: Conversation | undefined;
  if (message.conversationExternalId) {
    [existing] = await db
      .select()
      .from(conversations)
      .where(and(eq(conversations.workspaceId, workspaceId), eq(conversations.externalId, message.conversationExternalId)))
      .limit(1);
  }
  if (!existing) {
    // Sin ID externo reutilizamos la conversación abierta más reciente de ese contacto/canal.
    [existing] = await db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.workspaceId, workspaceId),
          eq(conversations.contactId, contactId),
          eq(conversations.channelId, channelId),
          ne(conversations.status, "resolved"),
        ),
      )
      .orderBy(desc(conversations.lastMessageAt))
      .limit(1);
  }
  if (existing) return { id: existing.id, created: false };

  const metadataSubject = message.metadata.subject;
  const [created] = await db
    .insert(conversations)
    .values({
      workspaceId,
      externalId: message.conversationExternalId ?? null,
      contactId,
      channelId,
      subject: typeof metadataSubject === "string" ? metadataSubject : null,
      status: "open",
      priority: "normal",
      unread: 0,
      lastMessageAt: at,
      lastMessage: message.text,
    })
    .onConflictDoNothing()
    .returning({ id: conversations.id });
  if (created) return { id: created.id, created: true };

  if (message.conversationExternalId) {
    const [found] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(and(eq(conversations.workspaceId, workspaceId), eq(conversations.externalId, message.conversationExternalId)))
      .limit(1);
    if (found) return { id: found.id, created: false };
  }
  throw new Error("No se pudo resolver la conversación del mensaje");
}

export async function ingestCanonicalMessage(
  msg: CanonicalMessage,
): Promise<{ conversationId: string; messageId: string; created: boolean }> {
  // Validación en la frontera: los webhooks son entrada del usuario.
  const message = CanonicalMessageSchema.parse(msg);
  const workspaceId = await getWorkspaceId();
  const occurredAt = message.occurredAt ? new Date(message.occurredAt) : new Date();

  // Antes de resolver contacto y conversación: un reintento no debe crear filas nuevas.
  const [duplicate] = await db
    .select({ id: messages.id, conversationId: messages.conversationId })
    .from(messages)
    .where(eq(messages.externalMessageId, message.externalId))
    .limit(1);
  if (duplicate) {
    return { conversationId: duplicate.conversationId, messageId: duplicate.id, created: false };
  }

  const channel = await resolveChannelForIngest(message, workspaceId);
  const contact = await resolveContactForIngest(message, workspaceId, occurredAt);
  const conversation = await resolveConversationForIngest(message, workspaceId, contact.id, channel.id, occurredAt);

  const senderType = message.direction === "outbound" ? "agent" : "contact";
  const [inserted] = await db
    .insert(messages)
    .values({
      workspaceId,
      conversationId: conversation.id,
      direction: message.direction,
      senderType,
      senderName: senderType === "contact" ? (message.contact.displayName ?? message.contact.externalId) : "Nexo",
      bodyText: message.text,
      attachments: message.attachments,
      externalMessageId: message.externalId,
      threadKey: message.threadKey ?? null,
      metadata: message.metadata,
      occurredAt,
    })
    .onConflictDoNothing({ target: messages.externalMessageId })
    .returning({ id: messages.id });

  if (!inserted) {
    // Otro webhook ganó la carrera por el mismo externalId.
    const [found] = await db
      .select({ id: messages.id })
      .from(messages)
      .where(eq(messages.externalMessageId, message.externalId))
      .limit(1);
    if (!found) throw new Error("No se pudo guardar el mensaje entrante");
    return { conversationId: conversation.id, messageId: found.id, created: false };
  }

  // CRM 3.0: si las reglas detectan que pide una persona, pausar el bot es lo primero.
  const rules = message.direction === "inbound" ? classifyByRules(message.text) : null;
  if (rules?.needsHuman) await pauseBot(conversation.id);

  await db
    .update(conversations)
    .set({ lastMessageAt: occurredAt, lastMessage: message.text, updatedAt: new Date() })
    .where(eq(conversations.id, conversation.id));
  if (message.direction === "inbound") {
    await db
      .update(conversations)
      .set({ unread: sql<number>`${conversations.unread} + 1` })
      .where(eq(conversations.id, conversation.id));
  } else {
    await db
      .update(conversations)
      .set({ firstResponseAt: sql<Date>`coalesce(${conversations.firstResponseAt}, ${occurredAt})` })
      .where(eq(conversations.id, conversation.id));
  }

  publishEvent(SSE_EVENTS.MESSAGE_CREATED, {
    conversationId: conversation.id,
    messageId: inserted.id,
    direction: message.direction,
    channel: message.channel,
    // Etiqueta necesaria para el SSE público del widget: nunca expone otros visitantes.
    visitorId: typeof message.metadata.visitorId === "string" ? message.metadata.visitorId : undefined,
  });
  publishEvent(SSE_EVENTS.CONVERSATION_UPDATED, {
    id: conversation.id,
    lastMessage: message.text,
    unread: message.direction === "inbound",
  });

  // IA gratuita (máx. 8 s; si falla quedan las reglas). Va antes de n8n y de las
  // reglas para que ninguna respuesta automática se proponga antes de escalar.
  let needsHuman = false;
  if (rules) {
    const result = await classifyText(message.text);
    needsHuman = result.needsHuman;
    if (needsHuman && !rules.needsHuman) await pauseBot(conversation.id);
    const followUp = needsHuman || result.segment === "pendiente_seguimiento";
    await saveClassification(conversation.id, inserted.id, message.metadata, result, followUp);
    if (needsHuman) {
      try {
        await recordAudit("sistema", "conversation.human_requested", conversation.id, {
          intent: result.intent,
          source: result.source,
        });
      } catch (error) {
        logClassificationError("No se pudo auditar", conversation.id, error);
      }
    }
    publishEvent(SSE_EVENTS.CONVERSATION_UPDATED, { id: conversation.id });
  }

  // n8n recibe cada mensaje entrante. En modo humano el evento viaja con el
  // flag en true para que el workflow no proponga respuestas automáticas.
  if (message.direction === "inbound") {
    try {
      const mode = needsHuman ? "human" : ((await getAutomationMode(conversation.id)) ?? "automatic");
      await enqueueAutomationEvent({
        type: "message.created",
        aggregateType: "message",
        aggregateId: inserted.id,
        dedupeKey: `message.created:${inserted.id}`,
        payload: {
          event: "message.created",
          contact_id: contact.id,
          conversation_id: conversation.id,
          message_id: inserted.id,
          channel: message.channel,
          direction: "incoming",
          automation_mode: mode,
          content: message.text,
          created_at: occurredAt.toISOString(),
        },
      });
    } catch {
      // La automatización es best-effort: no rechaza el mensaje del cliente.
    }
  }

  // Importación diferida para evitar el ciclo rules -> repository -> rules.
  // `evaluateRules` espera un RuleEvent: type / aggregateType / aggregateId / payload.
  try {
    const rulesModule = await import("@/lib/rules");
    const evaluate = (rulesModule as Record<string, unknown>).evaluateRules;
    if (typeof evaluate === "function") {
      await (evaluate as unknown as (event: {
        type: string;
        aggregateType: string;
        aggregateId: string;
        payload: Record<string, unknown>;
      }) => Promise<void>)({
        type: "message.received",
        aggregateType: "message",
        aggregateId: inserted.id,
        payload: {
          conversationId: conversation.id,
          messageId: inserted.id,
          contactId: contact.id,
          channel: message.channel,
          direction: message.direction,
          text: message.text,
        },
      });
    }
  } catch {
    // Las automatizaciones son una mejora: su fallo no debe rechazar el webhook.
  }

  return { conversationId: conversation.id, messageId: inserted.id, created: true };
}

// ---------------------------------------------------------------------------
// Mensajes salientes y dispatcher
// ---------------------------------------------------------------------------

export async function createOutboundMessage(input: {
  conversationId: string;
  channelId: string;
  recipient: string;
  body: string;
  authorType: "human" | "ai";
  status: "approved" | "queued";
  // La vista de aprobación devuelve `string | null`, así que aceptamos ambos.
  aiActionId?: string | null;
  // Clave estable para n8n/aprobaciones: evita dos envíos por la misma decisión.
  idempotencyKey?: string;
}): Promise<{ id: string; created: boolean }> {
  const workspaceId = await getWorkspaceId();
  const key = input.idempotencyKey ?? randomUUID();
  const [existing] = await db
    .select({ id: outboundMessages.id })
    .from(outboundMessages)
    .where(eq(outboundMessages.idempotencyKey, key))
    .limit(1);
  if (existing) return { id: existing.id, created: false };

  const [created] = await db
    .insert(outboundMessages)
    .values({
      workspaceId,
      conversationId: input.conversationId,
      channelId: input.channelId,
      recipient: input.recipient,
      body: input.body,
      authorType: input.authorType,
      status: input.status,
      idempotencyKey: key,
      aiActionId: input.aiActionId ?? null,
      scheduledAt: input.status === "queued" ? new Date() : null,
    })
    .onConflictDoNothing({ target: outboundMessages.idempotencyKey })
    .returning({ id: outboundMessages.id });
  if (!created) {
    const [found] = await db
      .select({ id: outboundMessages.id })
      .from(outboundMessages)
      .where(eq(outboundMessages.idempotencyKey, key))
      .limit(1);
    return { id: found.id, created: false };
  }

  if (input.aiActionId) {
    await db
      .update(aiActions)
      .set({ outboundMessageId: created.id })
      .where(eq(aiActions.id, input.aiActionId));
  }
  return { id: created.id, created: true };
}

export type OutboundDue = typeof outboundMessages.$inferSelect;
export type OutboundStatus = "pending" | "approved" | "queued" | "sending" | "sent" | "failed" | "unknown";
export type OutboundPatch = {
  externalMessageId?: string;
  sentAt?: Date;
  error?: string | null;
  scheduledAt?: Date | null;
};

export async function listDueOutbound(limit: number): Promise<OutboundDue[]> {
  const workspaceId = await getWorkspaceId();
  return db
    .select()
    .from(outboundMessages)
    .where(
      and(
        eq(outboundMessages.workspaceId, workspaceId),
        inArray(outboundMessages.status, ["approved", "queued"]),
        isNull(outboundMessages.sentAt),
        or(isNull(outboundMessages.scheduledAt), lte(outboundMessages.scheduledAt, new Date())),
      ),
    )
    .orderBy(asc(outboundMessages.scheduledAt))
    .limit(clampLimit(limit, 50));
}

export async function markOutbound(id: string, status: OutboundStatus, patch: OutboundPatch = {}): Promise<void> {
  const set: Partial<typeof outboundMessages.$inferInsert> = { status, updatedAt: new Date() };
  if (patch.externalMessageId !== undefined) set.externalMessageId = patch.externalMessageId;
  if (patch.sentAt !== undefined) set.sentAt = patch.sentAt;
  else if (status === "sent") set.sentAt = new Date();
  if (patch.error !== undefined) set.error = patch.error;
  if (patch.scheduledAt !== undefined) set.scheduledAt = patch.scheduledAt;
  await db.update(outboundMessages).set(set).where(eq(outboundMessages.id, id));
}

// ---------------------------------------------------------------------------
// Auditoría y login
// ---------------------------------------------------------------------------

export type AuditLogView = {
  id: string;
  actor: string;
  action: string;
  resourceId: string;
  metadata: unknown;
  createdAt: string;
};

export async function recordAudit(actor: string, action: string, resourceId: string, metadata: unknown): Promise<void> {
  const workspaceId = await getWorkspaceId();
  await db.insert(auditLogs).values({ workspaceId, actor, action, resourceId, metadata });
}

export async function listAuditLogs(limit = 50): Promise<AuditLogView[]> {
  const rows = await db
    .select()
    .from(auditLogs)
    .orderBy(desc(auditLogs.createdAt))
    .limit(clampLimit(limit, 50));
  return rows.map((row) => ({
    id: row.id,
    actor: row.actor,
    action: row.action,
    resourceId: row.resourceId,
    metadata: row.metadata,
    createdAt: row.createdAt.toISOString(),
  }));
}

/** Consulta que usa el endpoint de login: solo los campos necesarios para verificar la contraseña. */
export async function getAgentByEmail(
  email: string,
): Promise<{ id: string; email: string; passwordHash: string; name: string; role: string } | null> {
  const [row] = await db
    .select({
      id: agents.id,
      email: agents.email,
      passwordHash: agents.passwordHash,
      name: agents.displayName,
      role: agents.role,
    })
    .from(agents)
    .where(eq(agents.email, email))
    .limit(1);
  return row ?? null;
}
