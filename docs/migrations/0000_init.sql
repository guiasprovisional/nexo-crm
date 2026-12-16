-- ============================================================================
-- Nexo CRM · esquema inicial
-- Generado a partir de src/db/schema.ts (Drizzle). Idempotente: se puede
-- ejecutar más de una vez sobre la misma base sin perder datos.
-- Ejecutar en Supabase → SQL Editor antes del primer despliegue.
-- ============================================================================

create extension if not exists pgcrypto;
-- pgvector vive en el esquema `extensions` en Supabase; la columna lo referencia
-- con nombre calificado para no depender del search_path.
create extension if not exists vector with schema extensions;

-- ---------------------------------------------------------------------------
-- Núcleo: workspace, identidad y canales
-- ---------------------------------------------------------------------------

create table if not exists "workspace" (
  "id" uuid primary key default gen_random_uuid(),
  "name" text not null,
  "slug" text not null,
  "settings" jsonb not null default '{}'::jsonb,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create unique index if not exists "workspace_slug_idx" on "workspace" ("slug");

create table if not exists "agent" (
  "id" uuid primary key default gen_random_uuid(),
  "workspaceId" uuid not null references "workspace" ("id") on delete cascade,
  "email" text not null,
  "passwordHash" text not null,
  "displayName" text not null,
  "role" text not null default 'agent',
  "avatarUrl" text,
  "active" boolean not null default true,
  "lastSeenAt" timestamptz,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create unique index if not exists "agent_workspace_email_idx" on "agent" ("workspaceId", "email");
create index if not exists "agent_workspace_idx" on "agent" ("workspaceId");

create table if not exists "apiToken" (
  "id" uuid primary key default gen_random_uuid(),
  "workspaceId" uuid not null references "workspace" ("id") on delete cascade,
  "name" text not null,
  "tokenHash" text not null unique,
  "lastUsedAt" timestamptz,
  "revokedAt" timestamptz,
  "createdAt" timestamptz not null default now()
);
create index if not exists "api_token_workspace_idx" on "apiToken" ("workspaceId");

create table if not exists "channel" (
  "id" uuid primary key default gen_random_uuid(),
  "workspaceId" uuid not null references "workspace" ("id") on delete cascade,
  "type" text not null,
  "externalIdentifier" text not null default '',
  "encryptedConfig" text not null,
  "enabled" boolean not null default true,
  "lastSyncAt" timestamptz,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create unique index if not exists "channel_workspace_type_idx" on "channel" ("workspaceId", "type");

-- ---------------------------------------------------------------------------
-- Contactos y atributos
-- ---------------------------------------------------------------------------

create table if not exists "contact" (
  "id" uuid primary key default gen_random_uuid(),
  "workspaceId" uuid not null references "workspace" ("id") on delete cascade,
  "externalId" text not null,
  "displayName" text not null default '',
  "email" text,
  "phone" text,
  "avatarUrl" text,
  "lifecycleStage" text not null default 'lead',
  "attributes" jsonb not null default '{}'::jsonb,
  "lastSeenAt" timestamptz,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create unique index if not exists "contact_workspace_external_idx" on "contact" ("workspaceId", "externalId");
create index if not exists "contact_workspace_idx" on "contact" ("workspaceId");

create table if not exists "customAttributeDefinition" (
  "id" uuid primary key default gen_random_uuid(),
  "workspaceId" uuid not null references "workspace" ("id") on delete cascade,
  "key" text not null,
  "label" text not null,
  "fieldType" text not null default 'text',
  "options" jsonb not null default '[]'::jsonb,
  "required" boolean not null default false,
  "createdAt" timestamptz not null default now()
);
create unique index if not exists "custom_attribute_workspace_key_idx"
  on "customAttributeDefinition" ("workspaceId", "key");

create table if not exists "note" (
  "id" uuid primary key default gen_random_uuid(),
  "workspaceId" uuid not null references "workspace" ("id") on delete cascade,
  "contactId" uuid not null references "contact" ("id") on delete cascade,
  "authorAgentId" uuid references "agent" ("id") on delete set null,
  "body" text not null,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create index if not exists "note_contact_idx" on "note" ("contactId");

-- ---------------------------------------------------------------------------
-- Equipos y SLA
-- ---------------------------------------------------------------------------

create table if not exists "team" (
  "id" uuid primary key default gen_random_uuid(),
  "workspaceId" uuid not null references "workspace" ("id") on delete cascade,
  "name" text not null,
  "description" text,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create unique index if not exists "team_workspace_name_idx" on "team" ("workspaceId", "name");

create table if not exists "teamMember" (
  "teamId" uuid not null references "team" ("id") on delete cascade,
  "agentId" uuid not null references "agent" ("id") on delete cascade,
  "role" text not null default 'member',
  "createdAt" timestamptz not null default now(),
  primary key ("teamId", "agentId")
);

create table if not exists "slaPolicy" (
  "id" uuid primary key default gen_random_uuid(),
  "workspaceId" uuid not null references "workspace" ("id") on delete cascade,
  "name" text not null,
  "firstResponseMinutes" integer not null default 60,
  "resolutionMinutes" integer not null default 1440,
  "businessHours" jsonb not null default '{}'::jsonb,
  "active" boolean not null default true,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create index if not exists "sla_policy_workspace_idx" on "slaPolicy" ("workspaceId");

-- ---------------------------------------------------------------------------
-- Conversaciones y mensajes
-- ---------------------------------------------------------------------------

create table if not exists "conversation" (
  "id" uuid primary key default gen_random_uuid(),
  "workspaceId" uuid not null references "workspace" ("id") on delete cascade,
  "externalId" text,
  "contactId" uuid not null references "contact" ("id") on delete cascade,
  "channelId" uuid not null references "channel" ("id") on delete cascade,
  "subject" text,
  "status" text not null default 'open',
  "priority" text not null default 'normal',
  "automationMode" text not null default 'automatic',
  "assigneeAgentId" uuid references "agent" ("id") on delete set null,
  "assigneeId" text,
  "labels" jsonb not null default '[]'::jsonb,
  "teamId" uuid references "team" ("id") on delete set null,
  "slaPolicyId" uuid references "slaPolicy" ("id") on delete set null,
  "slaDueAt" timestamptz,
  "slaWarnedAt" timestamptz,
  "firstResponseAt" timestamptz,
  "resolvedAt" timestamptz,
  "lastMessageAt" timestamptz not null default now(),
  "lastMessage" text,
  "unread" integer not null default 0,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create index if not exists "conversation_status_last_message_idx" on "conversation" ("status", "lastMessageAt");
create index if not exists "conversation_contact_idx" on "conversation" ("contactId");
create index if not exists "conversation_channel_idx" on "conversation" ("channelId");
create index if not exists "conversation_assignee_idx" on "conversation" ("assigneeAgentId");
create unique index if not exists "conversation_external_idx"
  on "conversation" ("workspaceId", "externalId") where "externalId" is not null;

create table if not exists "message" (
  "id" uuid primary key default gen_random_uuid(),
  "workspaceId" uuid not null references "workspace" ("id") on delete cascade,
  "conversationId" uuid not null references "conversation" ("id") on delete cascade,
  "direction" text not null,
  "senderType" text not null default 'contact',
  "senderName" text,
  "senderAgentId" uuid references "agent" ("id") on delete set null,
  "bodyText" text,
  "bodyHtml" text,
  "attachments" jsonb not null default '[]'::jsonb,
  "externalMessageId" text unique,
  "threadKey" text,
  "metadata" jsonb not null default '{}'::jsonb,
  "occurredAt" timestamptz,
  "createdAt" timestamptz not null default now()
);
create index if not exists "message_conversation_idx" on "message" ("conversationId");
create index if not exists "message_thread_idx" on "message" ("conversationId", "threadKey");
create index if not exists "message_occurred_idx" on "message" ("occurredAt");

create table if not exists "label" (
  "id" uuid primary key default gen_random_uuid(),
  "workspaceId" uuid not null references "workspace" ("id") on delete cascade,
  "name" text not null,
  "color" text not null default '#6366f1',
  "createdAt" timestamptz not null default now()
);
create unique index if not exists "label_workspace_name_idx" on "label" ("workspaceId", "name");

create table if not exists "conversationLabel" (
  "conversationId" uuid not null references "conversation" ("id") on delete cascade,
  "labelId" uuid not null references "label" ("id") on delete cascade,
  "createdAt" timestamptz not null default now(),
  primary key ("conversationId", "labelId")
);

-- ---------------------------------------------------------------------------
-- Pipeline comercial
-- ---------------------------------------------------------------------------

create table if not exists "opportunity" (
  "id" uuid primary key default gen_random_uuid(),
  "workspaceId" uuid not null references "workspace" ("id") on delete cascade,
  "contactId" uuid not null references "contact" ("id") on delete cascade,
  "title" text not null,
  "stage" text not null default 'new',
  "value" real not null default 0,
  "currency" text not null default 'MXN',
  "ownerAgentId" uuid references "agent" ("id") on delete set null,
  "expectedCloseAt" timestamptz,
  "notes" text,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create index if not exists "opportunity_workspace_stage_idx" on "opportunity" ("workspaceId", "stage");
create index if not exists "opportunity_contact_idx" on "opportunity" ("contactId");

-- ---------------------------------------------------------------------------
-- Eventos, automatizaciones y salida
-- ---------------------------------------------------------------------------

create table if not exists "event" (
  "id" uuid primary key default gen_random_uuid(),
  "workspaceId" uuid not null references "workspace" ("id") on delete cascade,
  "type" text not null,
  "aggregateType" text not null,
  "aggregateId" text not null,
  "source" text not null,
  "payload" jsonb not null default '{}'::jsonb,
  "dedupeKey" text not null unique,
  "processedAt" timestamptz,
  "createdAt" timestamptz not null default now()
);
create index if not exists "event_type_created_idx" on "event" ("type", "createdAt");

create table if not exists "automationRule" (
  "id" uuid primary key default gen_random_uuid(),
  "workspaceId" uuid not null references "workspace" ("id") on delete cascade,
  "name" text not null,
  "active" boolean not null default true,
  "trigger" text not null,
  "conditions" jsonb not null default '{}'::jsonb,
  "actions" jsonb not null default '[]'::jsonb,
  "priority" integer not null default 0,
  "cooldownMinutes" integer not null default 0,
  "lastRunAt" timestamptz,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create index if not exists "automation_rule_workspace_idx" on "automationRule" ("workspaceId", "active");

create table if not exists "ruleRun" (
  "id" uuid primary key default gen_random_uuid(),
  "workspaceId" uuid not null references "workspace" ("id") on delete cascade,
  "ruleId" uuid not null references "automationRule" ("id") on delete cascade,
  "eventType" text,
  "aggregateType" text,
  "aggregateId" text,
  "status" text,
  "durationMs" integer,
  "eventId" uuid references "event" ("id") on delete set null,
  "conversationId" uuid references "conversation" ("id") on delete cascade,
  "matched" boolean not null default false,
  "action" jsonb not null default '{}'::jsonb,
  "error" text,
  "createdAt" timestamptz not null default now()
);
create index if not exists "rule_run_rule_idx" on "ruleRun" ("ruleId");
create index if not exists "rule_run_conversation_idx" on "ruleRun" ("conversationId");

create table if not exists "outboundMessage" (
  "id" uuid primary key default gen_random_uuid(),
  "workspaceId" uuid not null references "workspace" ("id") on delete cascade,
  "conversationId" uuid not null references "conversation" ("id") on delete cascade,
  "channelId" uuid not null references "channel" ("id") on delete cascade,
  "recipient" text not null,
  "body" text not null,
  "attachments" jsonb not null default '[]'::jsonb,
  "authorType" text not null default 'human',
  "status" text not null default 'pending',
  "idempotencyKey" text not null unique,
  "aiActionId" uuid,
  "scheduledAt" timestamptz,
  "sentAt" timestamptz,
  "externalMessageId" text,
  "error" text,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create index if not exists "outbound_status_scheduled_idx" on "outboundMessage" ("status", "scheduledAt");
create index if not exists "outbound_conversation_idx" on "outboundMessage" ("conversationId");

create table if not exists "attachment" (
  "id" uuid primary key default gen_random_uuid(),
  "workspaceId" uuid not null references "workspace" ("id") on delete cascade,
  "messageId" uuid references "message" ("id") on delete cascade,
  "outboundMessageId" uuid references "outboundMessage" ("id") on delete cascade,
  "key" text not null,
  "url" text,
  "mime" text not null default 'application/octet-stream',
  "name" text,
  "size" integer,
  "createdAt" timestamptz not null default now()
);
create index if not exists "attachment_message_idx" on "attachment" ("messageId");
create index if not exists "attachment_outbound_idx" on "attachment" ("outboundMessageId");

create table if not exists "aiAction" (
  "id" uuid primary key default gen_random_uuid(),
  "workspaceId" uuid not null references "workspace" ("id") on delete cascade,
  "conversationId" uuid not null references "conversation" ("id") on delete cascade,
  "channelId" uuid,
  "recipient" text,
  "model" text,
  "promptTokens" integer not null default 0,
  "completionTokens" integer not null default 0,
  "costCents" real not null default 0,
  "confidence" real,
  "citations" jsonb not null default '[]'::jsonb,
  "riskFlags" jsonb not null default '[]'::jsonb,
  "proposalText" text,
  "status" text not null default 'proposed',
  "approvalId" uuid,
  "outboundMessageId" uuid,
  "createdAt" timestamptz not null default now()
);
create index if not exists "ai_action_conversation_idx" on "aiAction" ("conversationId");

create table if not exists "approval" (
  "id" uuid primary key default gen_random_uuid(),
  "workspaceId" uuid not null references "workspace" ("id") on delete cascade,
  "conversationId" uuid not null references "conversation" ("id") on delete cascade,
  "channelId" uuid references "channel" ("id") on delete set null,
  "recipient" text not null default '',
  "aiActionId" uuid references "aiAction" ("id") on delete set null,
  "actionType" text not null,
  "resourceId" text not null,
  "proposedText" text not null,
  "editedText" text,
  "status" text not null default 'pending',
  "approverAgentId" uuid references "agent" ("id") on delete set null,
  "callbackTokenHash" text not null unique,
  "expiresAt" timestamptz not null,
  "decidedAt" timestamptz,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create index if not exists "approval_status_created_idx" on "approval" ("status", "createdAt");
create index if not exists "approval_conversation_idx" on "approval" ("conversationId");

create table if not exists "aiAudit" (
  "id" uuid primary key default gen_random_uuid(),
  "workspaceId" uuid not null references "workspace" ("id") on delete cascade,
  "actionType" text,
  "resourceId" text,
  "payload" jsonb not null default '{}'::jsonb,
  "aiActionId" uuid,
  "conversationId" uuid references "conversation" ("id") on delete cascade,
  "model" text,
  "prompt" text,
  "response" text,
  "promptTokens" integer not null default 0,
  "completionTokens" integer not null default 0,
  "costCents" real not null default 0,
  "latencyMs" integer not null default 0,
  "createdAt" timestamptz not null default now()
);
create index if not exists "ai_audit_conversation_idx" on "aiAudit" ("conversationId");

create table if not exists "auditLog" (
  "id" uuid primary key default gen_random_uuid(),
  "workspaceId" uuid not null references "workspace" ("id") on delete cascade,
  "actor" text not null,
  "action" text not null,
  "resourceId" text not null,
  "metadata" jsonb not null default '{}'::jsonb,
  "ip" text,
  "userAgent" text,
  "createdAt" timestamptz not null default now()
);
create index if not exists "audit_log_workspace_created_idx" on "auditLog" ("workspaceId", "createdAt");

-- ---------------------------------------------------------------------------
-- Base de conocimiento y webhooks
-- ---------------------------------------------------------------------------

create table if not exists "kbDocument" (
  "id" uuid primary key default gen_random_uuid(),
  "workspaceId" uuid not null references "workspace" ("id") on delete cascade,
  "title" text not null,
  "slug" text not null,
  "sourcePath" text,
  "contentHash" text,
  "text" text not null default '',
  "embedding" extensions.vector(1536),
  "tags" text[] not null default '{}',
  "published" boolean not null default false,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create unique index if not exists "kb_document_workspace_slug_idx" on "kbDocument" ("workspaceId", "slug");

create table if not exists "webhookSubscription" (
  "id" uuid primary key default gen_random_uuid(),
  "workspaceId" uuid not null references "workspace" ("id") on delete cascade,
  "url" text not null,
  "events" text[] not null default '{}',
  "secretHash" text,
  "enabled" boolean not null default true,
  "createdAt" timestamptz not null default now()
);
create index if not exists "webhook_subscription_workspace_idx" on "webhookSubscription" ("workspaceId");

create table if not exists "webhookDelivery" (
  "id" uuid primary key default gen_random_uuid(),
  "workspaceId" uuid not null references "workspace" ("id") on delete cascade,
  "eventId" uuid references "event" ("id") on delete set null,
  "url" text not null,
  "status" text not null default 'pending',
  "attempts" integer not null default 0,
  "responseCode" integer,
  "nextAttemptAt" timestamptz,
  "deliveredAt" timestamptz,
  "lastError" text,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create index if not exists "webhook_delivery_status_next_idx" on "webhookDelivery" ("status", "nextAttemptAt");

-- ---------------------------------------------------------------------------
-- RLS: niega todo por defecto a las llaves públicas (anon/publishable).
-- La app entra como `postgres` por DATABASE_URL, que omite RLS; el navegador
-- nunca recibe llaves de Supabase. Ver docs/rls-policies.sql para el detalle.
-- ---------------------------------------------------------------------------

do $$
declare t text;
begin
  for t in
    select tablename from pg_tables where schemaname = 'public'
  loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;
