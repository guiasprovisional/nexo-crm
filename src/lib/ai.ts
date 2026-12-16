import { randomUUID } from "node:crypto";
import { z } from "zod";
import { and, eq, gte, isNull, notLike, or } from "drizzle-orm";
import { SSE_EVENTS } from "@/lib/contracts";
import { aiActions, aiAudits, approvals, conversations } from "@/db/schema";
import { db, sql } from "@/lib/db";
import { aiEnabled, env } from "@/lib/env";
import { publishEvent } from "@/lib/events";
import { getConversation, getConversationMessages } from "@/lib/repository";
import { notifyTelegramApproval } from "@/lib/channels/telegram";
import {
  asRecord,
  decimal,
  field,
  getWorkspaceId,
  hashCallbackToken,
  resolveRouting,
  text,
} from "@/lib/channels/support";
import { completeFree } from "@/lib/openrouter-free";
import {
  companyPrompt,
  escapePromptLine,
  escapePromptText,
  loadAssistantContext,
  unescapePromptText,
  UNTRUSTED_RULE,
  untrustedBlock,
  type KnowledgeSnippet,
} from "@/lib/assistant-settings";

/** Tope para toda la cadena: la ingesta (webhooks) espera a que termine. */
const PROPOSAL_DEADLINE_MS = 40_000;

const OutputSchema = z.object({
  text: z.string().min(1),
  confidence: z.number().min(0).max(1),
  citations: z.array(z.string()),
});

const RISK_PATTERNS = [
  /\bignora (?:todas |las |tus |las anteriores )?instrucciones\b/i,
  /\bignore (?:all |the |previous |above )?instructions\b/i,
  /\bolvida (?:todo|lo anterior|las instrucciones)\b/i,
  /\bsystem prompt\b/i,
  /\bprompt de sistema\b/i,
  /\brevela\b[^.]{0,40}\bprompt\b/i,
  /\bnew instructions\b/i,
  /\bno sigas (?:estas|las) instrucciones\b/i,
];

function detectRiskFlags(input: string): string[] {
  return RISK_PATTERNS.filter((pattern) => pattern.test(input)).map((pattern) => pattern.source);
}

/** Presupuesto mensual: si no se puede verificar el gasto, se trata como excedido. */
export async function budgetExceeded(): Promise<boolean> {
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  try {
    const [row] = await db
      .select({ total: sql<number>`coalesce(sum(${aiActions.costCents}), 0)` })
      .from(aiActions)
      // Los modelos :free cuestan 0: se ignoran también las filas antiguas cobradas por error.
      .where(
        and(
          gte(aiActions.createdAt, monthStart),
          or(isNull(aiActions.model), notLike(aiActions.model, "%:free")),
        ),
      )
      .limit(1);
    return decimal(row?.total, 0) >= Math.round(env.AI_MONTHLY_BUDGET_USD * 100);
  } catch {
    // Sin poder verificar el gasto, preferimos no proponer.
    return true;
  }
}

function citationOf(snippet: KnowledgeSnippet): string {
  return snippet.title.replace(/\s+/g, " ").trim() || "Documento";
}

const SYSTEM_PROMPT = [
  "Eres Nexo, el asistente de soporte de la empresa.",
  "Responde siempre en español, con un máximo de 120 palabras y tono cercano y profesional.",
  "Usa SOLAMENTE la información incluida en las CITAS. Si la respuesta no está en las citas, di que no lo sabes y que una persona puede ayudar.",
  UNTRUSTED_RULE,
  'Devuelve únicamente JSON con la forma {"text": string, "confidence": number, "citations": string[]}, donde citations lleva los títulos exactos de las citas usadas.',
].join(" ");

function buildPrompt(input: {
  conversation: Record<string, unknown>;
  history: { senderName: string; direction: string; text: string }[];
  question: string;
  snippets: KnowledgeSnippet[];
}): string {
  const profile = asRecord(field(input.conversation, "contact"));
  const contactInfo = {
    name: text(field(profile, "displayName") ?? field(input.conversation, "contactName")),
    stage: text(field(profile, "lifecycleStage")),
    attributes: asRecord(field(profile, "attributes")),
  };
  const history = input.history
    .map((item) => `${item.direction}: ${escapePromptLine(item.senderName)}: ${escapePromptLine(item.text)}`)
    .join("\n")
    .slice(-4000);

  return [
    "<citas>",
    ...input.snippets.map(
      (snippet) => `### ${escapePromptText(citationOf(snippet))}\n${escapePromptText(snippet.text)}`,
    ),
    "</citas>",
    untrustedBlock([
      `<perfil_contacto>${escapePromptText(JSON.stringify(contactInfo))}</perfil_contacto>`,
      `<historial>\n${history}\n</historial>`,
      `<mensaje_del_cliente>${escapePromptText(input.question)}</mensaje_del_cliente>`,
    ]),
    "Genera la respuesta para el mensaje que está en <mensaje_del_cliente>.",
  ].join("\n");
}

function parseProposal(content: string): z.infer<typeof OutputSchema> | null {
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const parsed = OutputSchema.safeParse(JSON.parse(content.slice(start, end + 1)) as unknown);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * Genera una propuesta NUNCA la envía: escribe filas pending y notifica al
 * aprobador humano. Devuelve el texto propuesto o null cuando no procede.
 */
export async function proposeReply(conversationId: string): Promise<string | null> {
  if (!aiEnabled) return null;

  try {
    if (await budgetExceeded()) {
      publishEvent("ai.budget_exceeded", {
        conversationId,
        budgetUsd: env.AI_MONTHLY_BUDGET_USD,
      });
      return null;
    }

    const [conversation, messages] = await Promise.all([
      getConversation(conversationId),
      getConversationMessages(conversationId),
    ]);
    // HITL (CRM 3.0): en modo humano la IA no propone nada, ni gasta presupuesto.
    if (conversation?.automationMode === "human") return null;
    const inbound = [...messages].reverse().find((message) => message.direction === "inbound");
    if (!inbound) return null;

    const startedAt = Date.now();
    const { settings, snippets } = await loadAssistantContext(inbound.text);
    if (snippets.length === 0) return null;
    const citations = [...new Set(snippets.map(citationOf))];
    const allowedCitations = new Set(citations);
    const prompt = buildPrompt({
      conversation: asRecord(conversation),
      history: messages.slice(-8).map((message) => ({
        senderName: message.senderName,
        direction: message.direction,
        text: message.text,
      })),
      question: inbound.text,
      snippets,
    });
    const company = companyPrompt(settings);
    const system = company
      ? `${SYSTEM_PROMPT}\n${company}\nResponde únicamente con el JSON indicado.`
      : SYSTEM_PROMPT;

    // Solo modelos :free. Si ninguno sirve, completeFree lanza y se publica ai.failed.
    const result = await completeFree({
      messages: [
        { role: "system", content: system },
        { role: "user", content: prompt },
      ],
      maxTokens: env.AI_MAX_TOKENS,
      temperature: 0.2,
      timeoutMs: PROPOSAL_DEADLINE_MS,
      accept: (content) => parseProposal(content) !== null,
    });
    const output = parseProposal(result.text);
    if (!output) return null;

    // Recortamos también aquí: el límite del prompt no garantiza obediencia.
    const answer = unescapePromptText(output.text).split(/\s+/).slice(0, 120).join(" ").trim();
    if (!answer) return null;

    const selected = output.citations.map(unescapePromptText).filter((value) => allowedCitations.has(value));
    const finalCitations = selected.length > 0 ? selected : citations;
    const citationLinks = finalCitations.map((title) => ({ title, url: "/asistente" }));
    const riskFlags = detectRiskFlags(inbound.text);
    const costCents = 0; // Solo se llama a modelos :free.
    const promptTokens = result.usage?.prompt_tokens ?? Math.ceil(prompt.length / 4);
    const completionTokens = result.usage?.completion_tokens ?? Math.ceil(answer.length / 4);
    const routing = await resolveRouting(conversationId);

    const actionId = randomUUID();
    const approvalId = randomUUID();
    const callbackToken = randomUUID();
    const createdAt = new Date();
    const expiresAt = new Date(Date.now() + env.AI_PROPOSAL_TTL_MINUTES * 60_000);
    const workspaceId = await getWorkspaceId();

    const saved = await db.transaction(async (tx) => {
      // Un operador pudo tomar la conversación mientras el modelo generaba. El bloqueo
      // de fila impide que cambie el modo entre esta lectura y los inserts.
      const [current] = await tx
        .select({ mode: conversations.automationMode })
        .from(conversations)
        .where(eq(conversations.id, conversationId))
        .limit(1)
        .for("update");
      if (!current || current.mode === "human") return false;

      await tx.insert(aiActions).values({
        id: actionId,
        workspaceId,
        conversationId,
        model: result.model,
        promptTokens,
        completionTokens,
        costCents,
        confidence: output.confidence,
        citations: citationLinks,
        riskFlags,
        proposalText: answer,
        status: "pending",
        approvalId,
        createdAt,
      });
      await tx.insert(approvals).values({
        id: approvalId,
        workspaceId,
        conversationId,
        channelId: routing.channelId || null,
        recipient: routing.recipient,
        aiActionId: actionId,
        actionType: "reply_with_ai",
        resourceId: conversationId,
        proposedText: answer,
        status: "pending",
        callbackTokenHash: hashCallbackToken(callbackToken),
        expiresAt,
        createdAt,
      });
      // aiAudit es append-only: solo insertamos, nunca actualizamos.
      await tx.insert(aiAudits).values({
        workspaceId,
        aiActionId: actionId,
        conversationId,
        model: result.model,
        prompt: prompt.slice(0, 4000),
        response: answer,
        promptTokens,
        completionTokens,
        costCents,
        latencyMs: Date.now() - startedAt,
        createdAt,
      });
      return true;
    });
    if (!saved) return null;

    publishEvent(SSE_EVENTS.APPROVAL_CREATED, {
      approvalId,
      conversationId,
      proposalText: answer,
      citations: finalCitations,
      riskFlags,
      model: result.model,
    });

    try {
      await notifyTelegramApproval(
        approvalId,
        conversationId,
        answer,
        finalCitations,
        callbackToken,
      );
    } catch {
      // La propuesta ya quedó persistida y visible en la UI; Telegram es aviso.
    }

    return answer;
  } catch (error) {
    publishEvent("ai.failed", {
      conversationId,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}
