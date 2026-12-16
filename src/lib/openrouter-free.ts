/**
 * Único cliente de OpenRouter. Solo servidor.
 * Regla dura: a la API solo se envían ids ":free"; si ninguno responde se lanza
 * un error, nunca se recurre a un modelo de pago. Los errores no llevan la key,
 * ni mensajes de la red, ni texto del cliente.
 */
import { aiEnabled, env } from "@/lib/env";

export type FreeChatMessage = { role: "system" | "user" | "assistant"; content: string };

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

/**
 * Respaldo, todos con precio 0 y sin fecha de expiración publicada en
 * https://openrouter.ai/api/v1/models (consultado el 2026-12-15).
 */
const FREE_MODEL_CHAIN = [
  "google/gemma-4-31b-it:free",
  "google/gemma-4-26b-a4b-it:free",
  "z-ai/glm-5.3:free",
  "nvidia/nemotron-3-ultra-550b-a55b:free",
];

const PER_MODEL_TIMEOUT_MS = 20_000;
const DEFAULT_TOTAL_TIMEOUT_MS = 50_000;

// Modelos reasoning: gastan tokens razonando antes de responder y con poco
// margen cortan la respuesta, por eso su suelo de tokens es mayor.
const REASONING_MARKERS = ["muse-ember", "nemotron", "flint", "glm"];

/** El modelo configurado va primero solo si es gratuito. */
function modelChain(): string[] {
  return [...new Set([env.OPENROUTER_MODEL.trim(), ...FREE_MODEL_CHAIN])].filter((id) => id.endsWith(":free"));
}

/** Las llamadas free cuestan $0: pedir de más no cuesta y evita respuestas truncadas. */
function maxTokensFor(model: string, requested = 900): number {
  const reasoning = REASONING_MARKERS.some((marker) => model.toLowerCase().includes(marker));
  return Math.max(requested, reasoning ? 2000 : 900);
}

/** Se pide poco razonamiento (o ninguno) para responder antes del timeout. */
function reasoningParams(model: string): { reasoning?: Record<string, unknown> } {
  const id = model.toLowerCase();
  if (id.includes("glm")) return { reasoning: { effort: "low", exclude: true } };
  if (id.includes("nemotron-3-ultra")) return { reasoning: { effort: "none" } };
  if (id.includes("muse-ember")) return { reasoning: { exclude: true } };
  return {};
}

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => {
      const { text, type } = (part ?? {}) as { text?: unknown; type?: unknown };
      return typeof text === "string" && (type === undefined || type === "text") ? text : "";
    })
    .join("");
}

function tokenUsage(value: unknown): { prompt_tokens?: number; completion_tokens?: number } | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { prompt_tokens, completion_tokens } = value as Record<string, unknown>;
  return {
    ...(typeof prompt_tokens === "number" ? { prompt_tokens } : {}),
    ...(typeof completion_tokens === "number" ? { completion_tokens } : {}),
  };
}

export function freeAiAvailable(): boolean {
  return aiEnabled;
}

/**
 * Recorre la cadena hasta obtener texto. `timeoutMs` es el presupuesto total de
 * la cadena. `accept` (opcional) descarta una respuesta inservible, p. ej. un
 * JSON inválido, para probar el siguiente modelo.
 */
export async function completeFree(o: {
  messages: FreeChatMessage[];
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  accept?: (text: string) => boolean;
}): Promise<{ text: string; model: string; usage?: { prompt_tokens?: number; completion_tokens?: number } }> {
  if (!freeAiAvailable()) throw new Error("La IA no está configurada o está desactivada.");

  const deadline = Date.now() + (o.timeoutMs ?? DEFAULT_TOTAL_TIMEOUT_MS);
  let lastDetail = "se agotó el tiempo de espera";

  for (const model of modelChain()) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(PER_MODEL_TIMEOUT_MS, remaining));
    try {
      const response = await fetch(OPENROUTER_URL, {
        method: "POST",
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
          "HTTP-Referer": env.APP_URL,
          "X-Title": "Nexo",
          "Content-Type": "application/json",
        },
        // Sin response_format: los proveedores free lo rechazan.
        body: JSON.stringify({
          model,
          messages: o.messages,
          max_tokens: maxTokensFor(model, o.maxTokens),
          temperature: o.temperature ?? 0.3,
          ...reasoningParams(model),
        }),
      });

      if (!response.ok) {
        lastDetail = `HTTP ${response.status} de ${model}`;
        continue;
      }

      const json = (await response.json()) as {
        choices?: { message?: { content?: unknown }; finish_reason?: unknown }[];
        usage?: unknown;
      } | null;
      const first = json?.choices?.[0];
      const text = contentText(first?.message?.content).trim();

      if (!text) {
        lastDetail = `contenido vacío de ${model}`;
      } else if (first?.finish_reason === "length" && text.length < 40) {
        // Cortado y demasiado corto para ser útil; con 40+ caracteres se acepta.
        lastDetail = `respuesta truncada de ${model}`;
      } else if (o.accept && !o.accept(text)) {
        lastDetail = `formato inesperado de ${model}`;
      } else {
        return { text, model, usage: tokenUsage(json?.usage) };
      }
    } catch {
      // Nunca se copia el error original: podría incluir cabeceras o la key.
      lastDetail = controller.signal.aborted
        ? `tiempo de espera agotado (${model})`
        : `error de red o respuesta inválida de ${model}`;
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(
    `Ningún modelo gratuito de IA respondió (no se usan modelos de pago). Inténtalo de nuevo en unos minutos. Detalle: ${lastDetail}`,
  );
}
