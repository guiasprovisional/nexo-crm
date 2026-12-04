-- ---------------------------------------------------------------------------
-- Nexo CRM · 0001_crm_enhancements.sql
-- Mejoras del CRM sobre un esquema ya creado por Drizzle. Idempotente: se puede
-- ejecutar varias veces y también antes de `npm run db:push` en una base vacía
-- (en ese caso solo crea la extensión; el resto lo crea Drizzle después).
--
-- Ejecutar en el SQL Editor de Supabase con la conexión directa (DIRECT_URL).
-- En una base vacía: 0001 -> npm run db:push -> docs/rls-policies.sql.
-- ---------------------------------------------------------------------------

BEGIN;

-- pgvector para kbDocument.embedding (vector(1536)), ver src/db/schema.ts.
CREATE EXTENSION IF NOT EXISTS vector;

-- Modo de automatización por conversación: "automatic" permite a n8n proponer
-- respuestas; "human" bloquea cualquier propuesta (ver /api/automations/reply).
DO $$
BEGIN
  IF to_regclass('public.conversation') IS NOT NULL THEN
    ALTER TABLE "conversation"
      ADD COLUMN IF NOT EXISTS "automationMode" text NOT NULL DEFAULT 'automatic';
  END IF;
END $$;

-- Pipeline comercial. Los nombres van entrecomillados porque el esquema usa
-- camelCase; las FK apuntan a las tablas creadas por Drizzle. Solo se crea si
-- ya existen workspace, contact y agent; si no, Drizzle la crea en db:push.
DO $$
BEGIN
  IF to_regclass('public.opportunity') IS NULL
     AND to_regclass('public.workspace') IS NOT NULL
     AND to_regclass('public.contact') IS NOT NULL
     AND to_regclass('public.agent') IS NOT NULL
  THEN
    CREATE TABLE "opportunity" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "workspaceId" uuid NOT NULL REFERENCES "workspace" ("id") ON DELETE CASCADE,
      "contactId" uuid NOT NULL REFERENCES "contact" ("id") ON DELETE CASCADE,
      "title" text NOT NULL,
      "stage" text NOT NULL DEFAULT 'new',
      "value" real NOT NULL DEFAULT 0,
      "currency" text NOT NULL DEFAULT 'MXN',
      "ownerAgentId" uuid REFERENCES "agent" ("id") ON DELETE SET NULL,
      "expectedCloseAt" timestamptz,
      "notes" text,
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL DEFAULT now()
    );
  END IF;
END $$;

-- Etapas válidas en la app (src/lib/contracts.ts): new, contacted, interested,
-- quote_sent, negotiation, won, lost. El default es 'new'.

DO $$
BEGIN
  IF to_regclass('public.opportunity') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS "opportunity_workspace_stage_idx"
      ON "opportunity" ("workspaceId", "stage");
    CREATE INDEX IF NOT EXISTS "opportunity_contact_idx"
      ON "opportunity" ("contactId");
  END IF;
END $$;

COMMIT;

-- Verificación rápida (solo lectura):
-- SELECT column_name, data_type, column_default FROM information_schema.columns
--   WHERE table_name = 'conversation' AND column_name = 'automationMode';
-- SELECT extname FROM pg_extension WHERE extname = 'vector';
-- SELECT to_regclass('public.opportunity');
