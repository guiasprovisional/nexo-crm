/**
 * Operaciones CRUD del CRM que aún no vivían en `repository.ts`.
 * Todas las escrituras llevan workspaceId y devuelven view types de contracts.
 */
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, or, sql, type SQL } from "drizzle-orm";
import {
  agents,
  channels,
  contacts,
  conversationLabels,
  conversations,
  events,
  labels,
  messages,
  notes,
  opportunities,
  teamMembers,
  teams,
  webhookDeliveries,
  workspaces,
  type Opportunity,
} from "@/db/schema";
import {
  OPPORTUNITY_STAGES,
  type AgentView,
  type AutomationMode,
  type ContactView,
  type IntegrationView,
  type LabelView,
  type MessageView,
  type NoteView,
  type OpportunityStage,
  type OpportunityView,
  type TeamView,
} from "@/lib/contracts";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { decryptConfig } from "@/lib/crypto";

const recordSchema = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** El proyecto trabaja con un workspace; se resuelve en servidor, nunca desde el cliente. */
export async function currentWorkspaceId(): Promise<string> {
  const [ws] = await db.select({ id: workspaces.id }).from(workspaces).orderBy(asc(workspaces.createdAt)).limit(1);
  if (!ws) throw new Error("WORKSPACE_MISSING");
  return ws.id;
}

// ---------------------------------------------------------------------------
// Equipo
// ---------------------------------------------------------------------------

export async function listAgents(): Promise<AgentView[]> {
  const workspaceId = await currentWorkspaceId();
  const rows = await db
    .select({ id: agents.id, displayName: agents.displayName, email: agents.email, role: agents.role, active: agents.active })
    .from(agents)
    .where(eq(agents.workspaceId, workspaceId))
    .orderBy(asc(agents.displayName));
  return rows;
}

export async function listTeams(): Promise<TeamView[]> {
  const workspaceId = await currentWorkspaceId();
  const rows = await db.select().from(teams).where(eq(teams.workspaceId, workspaceId)).orderBy(asc(teams.name));
  const members = await db
    .select({
      teamId: teamMembers.teamId,
      id: agents.id,
      displayName: agents.displayName,
      email: agents.email,
      role: agents.role,
      active: agents.active,
    })
    .from(teamMembers)
    .innerJoin(agents, eq(teamMembers.agentId, agents.id))
    .orderBy(asc(agents.displayName));

  return rows.map((team) => ({
    id: team.id,
    name: team.name,
    description: team.description,
    members: members.filter((member) => member.teamId === team.id).map(({ teamId: _teamId, ...member }) => member),
  }));
}

// ---------------------------------------------------------------------------
// Etiquetas
// ---------------------------------------------------------------------------

export async function listLabels(): Promise<LabelView[]> {
  const workspaceId = await currentWorkspaceId();
  return db
    .select({ id: labels.id, name: labels.name, color: labels.color })
    .from(labels)
    .where(eq(labels.workspaceId, workspaceId))
    .orderBy(asc(labels.name));
}

export async function createLabel(input: { name: string; color: string }): Promise<LabelView> {
  const workspaceId = await currentWorkspaceId();
  const [created] = await db
    .insert(labels)
    .values({ workspaceId, name: input.name, color: input.color })
    .onConflictDoNothing()
    .returning({ id: labels.id, name: labels.name, color: labels.color });
  if (!created) {
    const [existing] = await db
      .select({ id: labels.id, name: labels.name, color: labels.color })
      .from(labels)
      .where(and(eq(labels.workspaceId, workspaceId), eq(labels.name, input.name)))
      .limit(1);
    if (existing) await db.update(labels).set({ color: input.color }).where(eq(labels.id, existing.id));
    return existing;
  }
  return created;
}

export async function updateLabel(id: string, patch: { name?: string; color?: string }): Promise<LabelView | null> {
  const workspaceId = await currentWorkspaceId();
  const [updated] = await db
    .update(labels)
    .set(patch)
    .where(and(eq(labels.id, id), eq(labels.workspaceId, workspaceId)))
    .returning({ id: labels.id, name: labels.name, color: labels.color });
  return updated ?? null;
}

export async function deleteLabel(id: string): Promise<boolean> {
  const [deleted] = await db.delete(labels).where(eq(labels.id, id)).returning({ id: labels.id });
  return Boolean(deleted);
}

// ---------------------------------------------------------------------------
// Notas internas (nunca se envían al contacto)
// ---------------------------------------------------------------------------

export async function listNotes(contactId: string): Promise<NoteView[]> {
  const rows = await db
    .select({ note: notes, authorName: agents.displayName })
    .from(notes)
    .leftJoin(agents, eq(notes.authorAgentId, agents.id))
    .where(eq(notes.contactId, contactId))
    .orderBy(desc(notes.createdAt));
  return rows.map(({ note, authorName }) => ({
    id: note.id,
    contactId: note.contactId,
    authorName: authorName ?? "Equipo Nexo",
    body: note.body,
    createdAt: note.createdAt.toISOString(),
  }));
}

export async function createNote(input: { contactId: string; authorAgentId: string | null; body: string }): Promise<NoteView> {
  const workspaceId = await currentWorkspaceId();
  const [created] = await db
    .insert(notes)
    .values({ workspaceId, contactId: input.contactId, authorAgentId: input.authorAgentId, body: input.body })
    .returning();
  return {
    id: created.id,
    contactId: created.contactId,
    authorName: "Tú",
    body: created.body,
    createdAt: created.createdAt.toISOString(),
  };
}

export async function deleteNote(id: string): Promise<boolean> {
  const [deleted] = await db.delete(notes).where(eq(notes.id, id)).returning({ id: notes.id });
  return Boolean(deleted);
}

// ---------------------------------------------------------------------------
// Contactos
// ---------------------------------------------------------------------------

const countConversations = db
  .select({ contactId: conversations.contactId, total: sql<number>`count(*)::int`.as("total") })
  .from(conversations)
  .groupBy(conversations.contactId)
  .as("contact_conversation_counts");

export async function listContactsFiltered(filter: {
  search?: string;
  stage?: string;
  limit?: number;
}): Promise<ContactView[]> {
  const workspaceId = await currentWorkspaceId();
  const search = filter.search?.trim().toLowerCase();
  const conditions = [eq(contacts.workspaceId, workspaceId)];
  if (filter.stage) conditions.push(eq(contacts.lifecycleStage, filter.stage));
  if (search) {
    conditions.push(
      or(
        sql`lower(${contacts.displayName}) like ${`%${search}%`}`,
        sql`lower(coalesce(${contacts.email}, '')) like ${`%${search}%`}`,
        sql`lower(coalesce(${contacts.phone}, '')) like ${`%${search}%`}`,
      )!,
    );
  }

  const rows = await db
    .select({ contact: contacts, total: countConversations.total })
    .from(contacts)
    .leftJoin(countConversations, eq(contacts.id, countConversations.contactId))
    .where(and(...conditions))
    .orderBy(desc(contacts.createdAt))
    .limit(Math.max(1, Math.min(Math.trunc(filter.limit ?? 200), 500)));

  return rows.map(({ contact, total }) => ({
    id: contact.id,
    displayName: contact.displayName,
    email: contact.email,
    phone: contact.phone,
    lifecycleStage: contact.lifecycleStage,
    attributes: recordSchema(contact.attributes),
    conversationCount: total ?? 0,
    createdAt: contact.createdAt.toISOString(),
  }));
}

export async function createContact(input: {
  displayName: string;
  externalId?: string;
  email?: string;
  phone?: string;
  lifecycleStage?: string;
  attributes?: Record<string, unknown>;
}): Promise<ContactView> {
  const workspaceId = await currentWorkspaceId();
  const externalId = input.externalId?.trim() || `manual:${randomUUID()}`;
  const email = input.email ? input.email.trim().toLowerCase() || null : null;
  const [created] = await db
    .insert(contacts)
    .values({
      workspaceId,
      externalId,
      displayName: input.displayName.trim(),
      email,
      phone: input.phone?.trim() || null,
      lifecycleStage: input.lifecycleStage?.trim() || "lead",
      attributes: input.attributes ?? {},
    })
    .onConflictDoNothing()
    .returning();
  if (!created) throw new Error("CONTACT_DUPLICATE");
  return {
    id: created.id,
    displayName: created.displayName,
    email: created.email,
    phone: created.phone,
    lifecycleStage: created.lifecycleStage,
    attributes: recordSchema(created.attributes),
    conversationCount: 0,
    createdAt: created.createdAt.toISOString(),
  };
}

export async function deleteContact(id: string): Promise<boolean> {
  const [deleted] = await db.delete(contacts).where(eq(contacts.id, id)).returning({ id: contacts.id });
  return Boolean(deleted);
}

/** Sugerencias de duplicados por email, teléfono o nombre (excluye el propio id). */
export async function findDuplicateContacts(input: {
  email?: string | null;
  phone?: string | null;
  displayName?: string | null;
  excludeId?: string;
}): Promise<ContactView[]> {
  const workspaceId = await currentWorkspaceId();
  const email = input.email?.trim().toLowerCase();
  const phone = input.phone?.trim();
  const name = input.displayName?.trim().toLowerCase();
  const comparisons: SQL[] = [];
  if (email) comparisons.push(sql`lower(coalesce(${contacts.email}, '')) = ${email}`);
  if (phone) comparisons.push(sql`coalesce(${contacts.phone}, '') = ${phone}`);
  if (name) comparisons.push(sql`lower(${contacts.displayName}) = ${name}`);
  if (comparisons.length === 0) return [];

  const conditions = [eq(contacts.workspaceId, workspaceId), or(...comparisons)!];
  if (input.excludeId) conditions.push(sql`${contacts.id} <> ${input.excludeId}::uuid`);
  const rows = await db.select().from(contacts).where(and(...conditions)).limit(10);
  return rows.map((contact) => ({
    id: contact.id,
    displayName: contact.displayName,
    email: contact.email,
    phone: contact.phone,
    lifecycleStage: contact.lifecycleStage,
    attributes: recordSchema(contact.attributes),
    conversationCount: 0,
    createdAt: contact.createdAt.toISOString(),
  }));
}

// ---------------------------------------------------------------------------
// Pipeline comercial
// ---------------------------------------------------------------------------

function toOpportunityView(row: Opportunity, contactName: string): OpportunityView {
  return {
    id: row.id,
    contactId: row.contactId,
    contactName,
    title: row.title,
    stage: (OPPORTUNITY_STAGES.includes(row.stage as OpportunityStage) ? row.stage : "new") as OpportunityStage,
    value: row.value,
    currency: row.currency,
    ownerAgentId: row.ownerAgentId,
    expectedCloseAt: row.expectedCloseAt?.toISOString() ?? null,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listOpportunities(): Promise<OpportunityView[]> {
  const workspaceId = await currentWorkspaceId();
  const rows = await db
    .select({ opportunity: opportunities, contactName: contacts.displayName })
    .from(opportunities)
    .innerJoin(contacts, eq(opportunities.contactId, contacts.id))
    .where(eq(opportunities.workspaceId, workspaceId))
    .orderBy(desc(opportunities.updatedAt));
  return rows.map(({ opportunity, contactName }) => toOpportunityView(opportunity, contactName));
}

export async function createOpportunity(input: {
  contactId: string;
  title: string;
  stage?: OpportunityStage;
  value?: number;
  currency?: string;
  ownerAgentId?: string | null;
  expectedCloseAt?: string | null;
  notes?: string | null;
}): Promise<OpportunityView> {
  const workspaceId = await currentWorkspaceId();
  const [contact] = await db
    .select({ displayName: contacts.displayName })
    .from(contacts)
    .where(and(eq(contacts.id, input.contactId), eq(contacts.workspaceId, workspaceId)))
    .limit(1);
  if (!contact) throw new Error("CONTACT_NOT_FOUND");
  const [created] = await db
    .insert(opportunities)
    .values({
      workspaceId,
      contactId: input.contactId,
      title: input.title,
      stage: input.stage ?? "new",
      value: input.value ?? 0,
      currency: input.currency ?? "MXN",
      ownerAgentId: input.ownerAgentId ?? null,
      expectedCloseAt: input.expectedCloseAt ? new Date(input.expectedCloseAt) : null,
      notes: input.notes ?? null,
    })
    .returning();
  return toOpportunityView(created, contact.displayName);
}

export async function updateOpportunity(
  id: string,
  patch: Partial<{
    title: string;
    stage: OpportunityStage;
    value: number;
    currency: string;
    ownerAgentId: string | null;
    expectedCloseAt: string | null;
    notes: string | null;
  }>,
): Promise<OpportunityView | null> {
  const set: Partial<typeof opportunities.$inferInsert> = { updatedAt: new Date() };
  if (patch.title !== undefined) set.title = patch.title;
  if (patch.stage !== undefined) set.stage = patch.stage;
  if (patch.value !== undefined) set.value = patch.value;
  if (patch.currency !== undefined) set.currency = patch.currency;
  if (patch.ownerAgentId !== undefined) set.ownerAgentId = patch.ownerAgentId;
  if (patch.expectedCloseAt !== undefined) {
    set.expectedCloseAt = patch.expectedCloseAt ? new Date(patch.expectedCloseAt) : null;
  }
  if (patch.notes !== undefined) set.notes = patch.notes;

  const [updated] = await db.update(opportunities).set(set).where(eq(opportunities.id, id)).returning();
  if (!updated) return null;
  const [contact] = await db
    .select({ displayName: contacts.displayName })
    .from(contacts)
    .where(eq(contacts.id, updated.contactId))
    .limit(1);
  return toOpportunityView(updated, contact?.displayName ?? "");
}

export async function deleteOpportunity(id: string): Promise<boolean> {
  const [deleted] = await db.delete(opportunities).where(eq(opportunities.id, id)).returning({ id: opportunities.id });
  return Boolean(deleted);
}

// ---------------------------------------------------------------------------
// Destinatario real y automatizaciones
// ---------------------------------------------------------------------------

/** Dirección externa a la que se envía la respuesta (nunca el UUID interno). */
export async function resolveOutboundRecipient(conversationId: string): Promise<string> {
  const [row] = await db
    .select({
      conversationExternalId: conversations.externalId,
      contactExternalId: contacts.externalId,
      email: contacts.email,
      phone: contacts.phone,
      channel: channels.type,
    })
    .from(conversations)
    .innerJoin(contacts, eq(conversations.contactId, contacts.id))
    .innerJoin(channels, eq(conversations.channelId, channels.id))
    .where(eq(conversations.id, conversationId))
    .limit(1);
  if (!row) throw new Error("CONVERSATION_NOT_FOUND");

  if (row.channel === "telegram" && row.conversationExternalId) return row.conversationExternalId;
  if (row.channel === "email" && row.email) return row.email;
  return row.conversationExternalId || row.contactExternalId || row.email || row.phone || "";
}

export async function getAutomationMode(conversationId: string): Promise<AutomationMode | null> {
  const [row] = await db
    .select({ mode: conversations.automationMode })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);
  return row?.mode === "human" ? "human" : row?.mode === "automatic" ? "automatic" : null;
}

/**
 * Publica un evento en la tabla `event` y crea su entrega HTTP. El dispatcher
 * es el único que hace la petición; aquí solo se persiste la intención.
 * La clave de dedupe evita reenviar el mismo mensaje aunque el webhook se repita.
 */
export async function enqueueAutomationEvent(input: {
  type: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
  dedupeKey: string;
}): Promise<void> {
  if (!env.OUTBOUND_WEBHOOK_URL) return;
  const workspaceId = await currentWorkspaceId();
  const [created] = await db
    .insert(events)
    .values({
      workspaceId,
      type: input.type,
      aggregateType: input.aggregateType,
      aggregateId: input.aggregateId,
      source: "nexo",
      payload: input.payload,
      dedupeKey: input.dedupeKey,
    })
    .onConflictDoNothing()
    .returning({ id: events.id });
  if (!created) return;

  await db.insert(webhookDeliveries).values({
    workspaceId,
    eventId: created.id,
    url: env.OUTBOUND_WEBHOOK_URL,
    status: "pending",
    nextAttemptAt: new Date(),
  });
}

/** Registro de eventos de integración con dedupe, sin reenviar a n8n (evita ciclos). */
export async function recordIntegrationEvent(input: {
  type: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
  dedupeKey: string;
}): Promise<boolean> {
  const workspaceId = await currentWorkspaceId();
  const [created] = await db
    .insert(events)
    .values({
      workspaceId,
      type: input.type,
      aggregateType: input.aggregateType,
      aggregateId: input.aggregateId,
      source: "n8n",
      payload: input.payload,
      dedupeKey: input.dedupeKey,
    })
    .onConflictDoNothing()
    .returning({ id: events.id });
  return Boolean(created);
}

/** Estado real de integraciones, calculado desde configuración cifrada y env. */
export async function listIntegrations(appUrl: string): Promise<IntegrationView[]> {
  const base = appUrl.replace(/\/+$/, "");
  const configured = async (type: string, key: string): Promise<boolean> => {
    const [row] = await db
      .select({ encryptedConfig: channels.encryptedConfig })
      .from(channels)
      .where(eq(channels.type, type))
      .limit(1);
    if (!row) return false;
    try {
      const config = decryptConfig<Record<string, unknown>>(row.encryptedConfig);
      return Boolean(config[key] && String(config[key]).length > 0);
    } catch {
      return false;
    }
  };
  const [telegramReady, whatsappReady, instagramReady, webReady] = await Promise.all([
    configured("telegram", "botToken"),
    configured("whatsapp", "accessToken"),
    configured("instagram", "accessToken"),
    (async () => {
      const [row] = await db.select({ id: channels.id }).from(channels).where(eq(channels.type, "web")).limit(1);
      return Boolean(row);
    })(),
  ]);
  const has = (ready: boolean) => ready;

  return [
    {
      key: "telegram",
      label: "Telegram",
      state: has(telegramReady) ? "connected" : "pending",
      detail: has(telegramReady)
        ? "Bot configurado. El webhook valida el secret_token y deduplica por message_id."
        : "Añade el bot token y el webhook secret en Canales para activarlo.",
      webhookUrl: `${base}/api/webhooks/telegram`,
    },
    {
      key: "n8n",
      label: "n8n",
      state: env.OUTBOUND_WEBHOOK_URL ? "connected" : "pending",
      detail: env.OUTBOUND_WEBHOOK_URL
        ? "Los mensajes entrantes se reenvían a la URL configurada con firma HMAC."
        : "Configura OUTBOUND_WEBHOOK_URL y OUTBOUND_WEBHOOK_SECRET para enviar eventos.",
      webhookUrl: null,
    },
    {
      key: "api",
      label: "API REST",
      state: env.API_ACCESS_TOKEN ? "connected" : "pending",
      detail: env.API_ACCESS_TOKEN
        ? "Token de API configurado. Consulta API_DOCUMENTATION.md."
        : "Configura API_ACCESS_TOKEN para habilitar el acceso externo por Bearer.",
      webhookUrl: null,
    },
    {
      key: "web",
      label: "Chat web",
      state: webReady ? "connected" : "pending",
      detail: webReady ? "Widget disponible en public/widget.js." : "Configura el canal web en Canales.",
      webhookUrl: null,
    },
    {
      key: "whatsapp",
      label: "WhatsApp Business",
      state: has(whatsappReady) ? "connected" : "pending",
      detail: has(whatsappReady)
        ? "Adapter listo; requiere verificación de Meta y número aprobado."
        : "Configuración pendiente en Canales.",
      webhookUrl: `${base}/api/webhooks/whatsapp`,
    },
    {
      key: "instagram",
      label: "Instagram DM",
      state: has(instagramReady) ? "connected" : "pending",
      detail: has(instagramReady)
        ? "Adapter listo; requiere cuenta Business vinculada."
        : "Configuración pendiente en Canales.",
      webhookUrl: `${base}/api/webhooks/instagram`,
    },
    {
      key: "messenger",
      label: "Facebook Messenger",
      state: "soon",
      detail: "Disponible próximamente. Comparte la infraestructura de Meta con WhatsApp e Instagram.",
      webhookUrl: null,
    },
    {
      key: "email",
      label: "Correo electrónico",
      state: "soon",
      detail: "IMAP IDLE no es compatible con serverless. Fase 2: importación por cron y SMTP.",
      webhookUrl: null,
    },
  ];
}

/**
 * La respuesta de un operador se guarda también en `message`: el hilo debe
 * sobrevivir a una recarga aunque el dispatcher todavía no haya entregado.
 */
export async function recordHumanReply(input: {
  conversationId: string;
  body: string;
  senderAgentId: string;
  senderName: string;
  outboundId: string;
}): Promise<MessageView> {
  const workspaceId = await currentWorkspaceId();
  const now = new Date();
  const [created] = await db
    .insert(messages)
    .values({
      workspaceId,
      conversationId: input.conversationId,
      direction: "outbound",
      senderType: "agent",
      senderName: input.senderName,
      senderAgentId: input.senderAgentId,
      bodyText: input.body,
      externalMessageId: `outbound:${input.outboundId}`,
      occurredAt: now,
    })
    .onConflictDoNothing()
    .returning();
  if (!created) throw new Error("REPLY_DUPLICATE");

  await db
    .update(conversations)
    .set({
      lastMessage: input.body,
      lastMessageAt: now,
      unread: 0,
      // postgres.js envía Date como texto local no parseable por PG: usar ISO.
      firstResponseAt: sql`coalesce(${conversations.firstResponseAt}, ${now.toISOString()}::timestamptz)`,
      updatedAt: now,
    })
    .where(eq(conversations.id, input.conversationId));

  return {
    id: created.id,
    conversationId: created.conversationId,
    direction: "outbound",
    senderType: "agent",
    senderName: input.senderName,
    text: created.bodyText ?? "",
    attachments: [],
    createdAt: now.toISOString(),
  };
}

/** Etiquetas asignadas, para el panel de conversación. */
export async function listConversationLabelNames(conversationId: string): Promise<string[]> {
  const rows = await db
    .select({ name: labels.name })
    .from(conversationLabels)
    .innerJoin(labels, eq(conversationLabels.labelId, labels.id))
    .where(eq(conversationLabels.conversationId, conversationId))
    .orderBy(asc(labels.name));
  return rows.map((row) => row.name);
}

export async function countOpportunitiesByStage(): Promise<Record<string, number>> {
  const workspaceId = await currentWorkspaceId();
  const rows = await db
    .select({ stage: opportunities.stage, total: sql<number>`count(*)::int`.as("total") })
    .from(opportunities)
    .where(eq(opportunities.workspaceId, workspaceId))
    .groupBy(opportunities.stage);
  return Object.fromEntries(rows.map((row) => [row.stage, row.total]));
}

export { recordSchema };
