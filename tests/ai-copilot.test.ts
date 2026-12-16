import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  env: {
    OPENROUTER_MODEL: "meta/muse-ember-1.1:free",
    OPENROUTER_API_KEY: "test-key",
    APP_URL: "http://localhost:3000",
  },
  budgetExceeded: vi.fn(async () => false),
}));

vi.mock("@/lib/env", () => ({ env: mocks.env, aiEnabled: true }));
vi.mock("@/lib/ai", () => ({ budgetExceeded: mocks.budgetExceeded }));
vi.mock("@/lib/repository", () => ({
  getConversation: vi.fn(async () => null),
  getConversationMessages: vi.fn(async () => []),
  getStats: vi.fn(async () => ({})),
  listConversations: vi.fn(async () => []),
}));

import {
  AiError,
  effectiveMaxTokens,
  isReasoningModel,
  openRouterChat,
  parseSummary,
} from "@/lib/ai-copilot";

function orResponse(content: string, finishReason = "stop") {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ message: { content }, finish_reason: finishReason }],
      usage: { prompt_tokens: 10, completion_tokens: 20 },
    }),
  };
}

function httpError(status: number) {
  return { ok: false, status, json: async () => ({}) };
}

beforeEach(() => {
  mocks.env.OPENROUTER_MODEL = "meta/muse-ember-1.1:free";
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("parseSummary", () => {
  it("parsea JSON válido", () => {
    const r = parseSummary(
      JSON.stringify({
        summary: "Cliente interesado en el plan anual.",
        sentiment: "positivo",
        intent: "compra",
        urgency: "high",
        nextAction: "Enviar cotización",
        tags: ["interesado", "plan-anual"],
      }),
    );
    expect(r).toEqual({
      summary: "Cliente interesado en el plan anual.",
      sentiment: "positivo",
      intent: "compra",
      urgency: "high",
      nextAction: "Enviar cotización",
      tags: ["interesado", "plan-anual"],
    });
  });

  it("extrae el JSON cuando hay basura alrededor", () => {
    const raw = "Claro, aquí va:\n```json\n{\"summary\":\"Resumen corto\",\"sentiment\":\"negativo\",\"intent\":\"queja\",\"urgency\":\"urgent\",\"nextAction\":\"Escalar\",\"tags\":[\"reembolso\"]}\n```\nFin.";
    const r = parseSummary(raw);
    expect(r.summary).toBe("Resumen corto");
    expect(r.sentiment).toBe("negativo");
    expect(r.urgency).toBe("urgent");
    expect(r.tags).toEqual(["reembolso"]);
  });

  it("cae al resumen de texto plano truncado a 400 si no hay JSON", () => {
    const r = parseSummary("esto no es json ".repeat(50));
    expect(r.sentiment).toBe("neutral");
    expect(r.urgency).toBe("normal");
    expect(r.intent).toBe("");
    expect(r.nextAction).toBe("");
    expect(r.tags).toEqual([]);
    expect(r.summary.length).toBeLessThanOrEqual(400);
  });

  it("usa fallbacks por campo ante enums inválidos sin perder el resto", () => {
    const r = parseSummary(
      JSON.stringify({
        summary: "Algo pasó",
        sentiment: "euforico",
        intent: "duda",
        urgency: "critical",
        nextAction: "Responder",
        tags: ["soporte"],
      }),
    );
    expect(r.summary).toBe("Algo pasó");
    expect(r.sentiment).toBe("neutral");
    expect(r.urgency).toBe("normal");
    expect(r.intent).toBe("duda");
    expect(r.tags).toEqual(["soporte"]);
  });
});

describe("tokens por tipo de modelo", () => {
  it("los reasoning usan suelo de 2000 tokens", () => {
    expect(isReasoningModel("meta/muse-ember-1.1:free")).toBe(true);
    expect(isReasoningModel("nvidia/nemotron-3:free")).toBe(true);
    expect(isReasoningModel("recursive/flint-v1.1:free")).toBe(true);
    expect(isReasoningModel("google/gemma-4-31b-it:free")).toBe(false);
    expect(effectiveMaxTokens("meta/muse-ember-1.1:free", 500)).toBe(2000);
    expect(effectiveMaxTokens("recursive/flint-v1.1:free", 600)).toBe(2000);
    expect(effectiveMaxTokens("meta/muse-ember-1.1:free", 3000)).toBe(3000);
  });

  it("los no-reasoning usan suelo de 900", () => {
    expect(effectiveMaxTokens("google/gemma-4-31b-it:free", 400)).toBe(900);
    expect(effectiveMaxTokens("google/gemma-4-31b-it:free")).toBe(900);
    expect(effectiveMaxTokens("google/gemma-4-31b-it:free", 1500)).toBe(1500);
  });
});

describe("openRouterChat (fetch mockeado)", () => {
  it("acepta una respuesta cortada (length) con >= 40 caracteres útiles", async () => {
    const longText = "Respuesta cortada a media frase pero con contenido útil suficiente.";
    expect(longText.trim().length).toBeGreaterThanOrEqual(40);
    const fetchMock = vi.fn(async () => orResponse(longText, "length"));
    vi.stubGlobal("fetch", fetchMock);

    const r = await openRouterChat({ messages: [{ role: "user", content: "hola" }], maxTokens: 500 });
    expect(r.text).toBe(longText);
    expect(r.model).toBe("meta/muse-ember-1.1:free");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const firstCall = fetchMock.mock.calls[0] as unknown as [string, { body: string }];
    const body = JSON.parse(String(firstCall[1].body)) as Record<string, unknown>;
    expect(body.max_tokens).toBe(2000);
    expect(body.reasoning).toEqual({ exclude: true });
    expect(body).not.toHaveProperty("response_format");
  });

  it("descarta una respuesta length demasiado corta y sigue la cadena", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(orResponse("hola", "length"))
      .mockResolvedValueOnce(orResponse("Respuesta completa del segundo modelo, gracias."));
    vi.stubGlobal("fetch", fetchMock);

    const r = await openRouterChat({ messages: [{ role: "user", content: "hola" }] });
    expect(r.model).toBe("google/gemma-4-26b-a4b-it:free");
    expect(r.text).toContain("segundo modelo");
  });

  it("pasa al siguiente modelo ante un 429 del primario", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(httpError(429))
      .mockResolvedValueOnce(orResponse("Respuesta del respaldo."));
    vi.stubGlobal("fetch", fetchMock);

    const r = await openRouterChat({ messages: [{ role: "user", content: "hola" }], maxTokens: 400 });
    expect(r.model).toBe("google/gemma-4-26b-a4b-it:free");
    const secondCall = fetchMock.mock.calls[1] as unknown as [string, { body: string }];
    const secondBody = JSON.parse(String(secondCall[1].body)) as Record<string, unknown>;
    expect(secondBody.max_tokens).toBe(900);
    expect(secondBody).not.toHaveProperty("reasoning");
  });

  it("con modelo primario de pago hace un solo intento y falla con AI_FAILED", async () => {
    mocks.env.OPENROUTER_MODEL = "openai/gpt-4o-mini";
    const fetchMock = vi.fn(async () => httpError(429));
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      openRouterChat({ messages: [{ role: "user", content: "hola" }] }),
    ).rejects.toMatchObject({ code: "AI_FAILED", status: 502 });
    await expect(
      openRouterChat({ messages: [{ role: "user", content: "hola" }] }),
    ).rejects.toBeInstanceOf(AiError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
