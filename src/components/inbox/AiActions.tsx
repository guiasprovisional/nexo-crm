"use client";

import { useEffect, useState } from "react";
import clsx from "clsx";
import { FileText, Languages, Loader2, Sparkles } from "lucide-react";
import { fetchApi, jsonRequest } from "../api";

type Props = {
  conversationId: string;
  lastInboundText: string | null;
  contactName: string;
  onUseDraft: (text: string) => void;
  onApplyTags?: (tags: string[]) => void;
};

type AiSummary = {
  summary: string;
  sentiment: "positivo" | "negativo" | "neutral";
  intent: string;
  urgency: string;
  nextAction: string;
  tags: string[];
  model: string;
};

type ActionKind = "suggest" | "summarize" | "translate";

const SENTIMENT_LABEL: Record<AiSummary["sentiment"], string> = {
  positivo: "Positivo",
  negativo: "Negativo",
  neutral: "Neutral",
};

const SENTIMENT_CLASS: Record<AiSummary["sentiment"], string> = {
  positivo: "border-success/25 bg-success/10 text-success",
  negativo: "border-danger/30 bg-danger/5 text-danger",
  neutral: "border-border bg-surface text-muted",
};

export function AiActions({ conversationId, lastInboundText, contactName, onUseDraft, onApplyTags }: Props) {
  const [loadingAction, setLoadingAction] = useState<ActionKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<AiSummary | null>(null);
  const [translation, setTranslation] = useState<string | null>(null);
  const [draftNotice, setDraftNotice] = useState(false);

  useEffect(() => {
    setSummary(null);
    setTranslation(null);
    setError(null);
    setDraftNotice(false);
    setLoadingAction(null);
  }, [conversationId]);

  useEffect(() => {
    if (!draftNotice) return;
    const timer = window.setTimeout(() => setDraftNotice(false), 5000);
    return () => window.clearTimeout(timer);
  }, [draftNotice]);

  async function suggest() {
    setLoadingAction("suggest");
    setError(null);
    try {
      const result = await fetchApi<{ draft: string; model: string }>(
        "/api/ai/suggest",
        jsonRequest("POST", { conversationId }),
      );
      onUseDraft(result.draft);
      setDraftNotice(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo generar el borrador con IA.");
    } finally {
      setLoadingAction(null);
    }
  }

  async function summarize() {
    setLoadingAction("summarize");
    setError(null);
    try {
      const result = await fetchApi<AiSummary>(
        "/api/ai/summarize",
        jsonRequest("POST", { conversationId }),
      );
      setSummary(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo resumir la conversación.");
    } finally {
      setLoadingAction(null);
    }
  }

  async function translate() {
    if (!lastInboundText) return;
    setLoadingAction("translate");
    setError(null);
    try {
      const result = await fetchApi<{ translation: string; model: string }>(
        "/api/ai/translate",
        jsonRequest("POST", { text: lastInboundText, target: "es" }),
      );
      setTranslation(result.translation);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo traducir el mensaje.");
    } finally {
      setLoadingAction(null);
    }
  }

  const busy = loadingAction !== null;
  const highUrgency = summary ? /alta|high|urgente/i.test(summary.urgency ?? "") : false;

  return (
    <div className="mb-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => void suggest()}
          disabled={busy}
          title={`Sugerir respuesta con IA para ${contactName}`}
          className="inline-flex items-center gap-1.5 rounded-full border border-accent/25 bg-accent/5 px-2.5 py-1 text-[0.75rem] font-medium text-accent transition hover:border-accent/50 hover:bg-accent/10 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loadingAction === "suggest" ? (
            <Loader2 size={13} strokeWidth={2} className="animate-spin" aria-hidden="true" />
          ) : (
            <Sparkles size={13} strokeWidth={2} aria-hidden="true" />
          )}
          Sugerir con IA
        </button>

        <button
          type="button"
          onClick={() => void summarize()}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 py-1 text-[0.75rem] font-medium text-navy transition hover:border-accent/40 hover:text-accent disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loadingAction === "summarize" ? (
            <Loader2 size={13} strokeWidth={2} className="animate-spin" aria-hidden="true" />
          ) : (
            <FileText size={13} strokeWidth={2} aria-hidden="true" />
          )}
          Resumir
        </button>

        <button
          type="button"
          onClick={() => void translate()}
          disabled={busy || !lastInboundText}
          title={lastInboundText ? "Traducir el último mensaje entrante al español" : "No hay mensaje entrante para traducir"}
          className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 py-1 text-[0.75rem] font-medium text-navy transition hover:border-accent/40 hover:text-accent disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loadingAction === "translate" ? (
            <Loader2 size={13} strokeWidth={2} className="animate-spin" aria-hidden="true" />
          ) : (
            <Languages size={13} strokeWidth={2} aria-hidden="true" />
          )}
          Traducir último
        </button>

        {draftNotice ? (
          <span className="text-[0.6875rem] font-medium text-navy">
            Borrador IA insertado en el editor — revísalo antes de enviar
          </span>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="mt-1.5 text-[0.75rem] text-danger">
          {error}
        </p>
      ) : null}

      {translation ? (
        <blockquote className="mt-2 rounded-xl border border-border bg-surface-2 px-3.5 py-2.5 text-[0.8125rem] leading-relaxed text-text">
          <span className="eyebrow mb-1 block">Traducción</span>
          {translation}
        </blockquote>
      ) : null}

      {summary ? (
        <div className="mt-2 rounded-xl border border-border bg-surface-2 px-3.5 py-3">
          <p className="eyebrow mb-1.5">Resumen IA</p>
          <p className="text-[0.8125rem] leading-relaxed text-text">{summary.summary}</p>

          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {summary.sentiment ? (
              <span className={clsx("inline-flex rounded-full border px-2 py-1 text-[0.6875rem] font-medium", SENTIMENT_CLASS[summary.sentiment] ?? SENTIMENT_CLASS.neutral)}>
                {SENTIMENT_LABEL[summary.sentiment] ?? summary.sentiment}
              </span>
            ) : null}
            {summary.intent ? (
              <span className="inline-flex rounded-full border border-border bg-surface px-2 py-1 text-[0.6875rem] text-navy">
                {summary.intent}
              </span>
            ) : null}
            {highUrgency ? (
              <span className="inline-flex rounded-full border border-warning/30 bg-warning/10 px-2 py-1 text-[0.6875rem] font-medium text-warning">
                Urgencia alta
              </span>
            ) : null}
            {summary.tags.map((tag) =>
              onApplyTags ? (
                <button
                  key={tag}
                  type="button"
                  title="Aplicar etiquetas"
                  onClick={() => onApplyTags(summary.tags)}
                  className="inline-flex rounded-full border border-accent/25 bg-accent/5 px-2 py-1 text-[0.6875rem] text-accent transition hover:border-accent/50 hover:bg-accent/10"
                >
                  #{tag}
                </button>
              ) : (
                <span
                  key={tag}
                  className="inline-flex rounded-full border border-border bg-surface px-2 py-1 text-[0.6875rem] text-muted"
                >
                  #{tag}
                </span>
              ),
            )}
          </div>

          {summary.nextAction ? (
            <p className="mt-2 text-[0.75rem] text-navy">
              <span className="font-medium">Siguiente paso:</span> {summary.nextAction}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
