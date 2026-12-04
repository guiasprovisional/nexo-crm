"use client";

import clsx from "clsx";
import { Bot, UserRound } from "lucide-react";
import {
  type AgentView,
  type AutomationMode,
  type ConversationStatus,
  type ConversationView,
  type LabelView,
  type Priority,
} from "@/lib/contracts";
import { Toggle } from "../ui";
import { PRIORITY_LABEL, STATUS_LABEL, STATUS_TONE } from "./format";
import { Badge } from "../ui";

export type ConversationPatch = {
  status?: ConversationStatus;
  priority?: Priority;
  assigneeAgentId?: string | null;
  automationMode?: AutomationMode;
  labels?: string[];
};

type Props = {
  conversation: ConversationView;
  agents: AgentView[];
  labels: LabelView[];
  busy: boolean;
  onPatch: (patch: ConversationPatch) => void;
};

const STATUSES: ConversationStatus[] = ["open", "pending", "resolved"];
const PRIORITIES: Priority[] = ["low", "normal", "high", "urgent"];

export function ConversationControls({ conversation, agents, labels, busy, onPatch }: Props) {
  const selected = new Set(conversation.labels);

  function toggleLabel(name: string) {
    const next = selected.has(name)
      ? conversation.labels.filter((item) => item !== name)
      : [...conversation.labels, name];
    onPatch({ labels: next });
  }

  return (
    <section aria-labelledby="gestion-conversacion" className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h3 id="gestion-conversacion" className="eyebrow">
          Gestión de la conversación
        </h3>
        <Badge tone={STATUS_TONE[conversation.status]}>{STATUS_LABEL[conversation.status]}</Badge>
      </div>

      <div>
        <p className="label">Estado</p>
        <div className="grid grid-cols-3 gap-1.5">
          {STATUSES.map((status) => (
            <button
              key={status}
              type="button"
              disabled={busy}
              aria-pressed={conversation.status === status}
              onClick={() => {
                if (conversation.status !== status) onPatch({ status });
              }}
              className={clsx(
                "rounded-lg border px-1 py-1.5 text-[0.6875rem] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                conversation.status === status
                  ? "border-accent/30 bg-accent/8 text-accent"
                  : "border-border bg-surface text-muted hover:bg-surface-3 hover:text-text",
              )}
            >
              {STATUS_LABEL[status]}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label htmlFor="prioridad-conversacion" className="label">
            Prioridad
          </label>
          <select
            id="prioridad-conversacion"
            className="input"
            value={conversation.priority}
            disabled={busy}
            onChange={(event) => onPatch({ priority: event.target.value as Priority })}
          >
            {PRIORITIES.map((priority) => (
              <option key={priority} value={priority}>
                {PRIORITY_LABEL[priority]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="responsable-conversacion" className="label">
            Responsable
          </label>
          <select
            id="responsable-conversacion"
            className="input"
            value={conversation.assigneeAgentId ?? ""}
            disabled={busy}
            onChange={(event) => onPatch({ assigneeAgentId: event.target.value || null })}
          >
            <option value="">Sin asignar</option>
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.displayName}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div>
        <p className="label">Etiquetas</p>
        {labels.length === 0 ? (
          <p className="text-[0.75rem] text-muted">
            Aún no hay etiquetas.{" "}
            <a href="/etiquetas" className="font-medium text-accent hover:underline">
              Crear etiquetas
            </a>
          </p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {labels.map((label) => {
              const checked = selected.has(label.name);
              return (
                <label
                  key={label.id}
                  className={clsx(
                    "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2 py-1 text-[0.6875rem] transition-colors",
                    checked ? "border-accent/30 bg-accent/8 text-text" : "border-border text-muted hover:bg-surface-3",
                  )}
                  style={{ borderColor: checked ? label.color : undefined }}
                >
                  <input
                    type="checkbox"
                    className="size-3 accent-[var(--color-accent)]"
                    checked={checked}
                    disabled={busy}
                    onChange={() => toggleLabel(label.name)}
                  />
                  <span className="size-1.5 rounded-full" style={{ background: label.color }} aria-hidden="true" />
                  {label.name}
                </label>
              );
            })}
          </div>
        )}
      </div>

      <div className="surface-2 p-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[0.8125rem] font-semibold text-text">
              {conversation.automationMode === "automatic" ? (
                <Bot size={14} strokeWidth={1.75} className="text-accent" aria-hidden="true" />
              ) : (
                <UserRound size={14} strokeWidth={1.75} className="text-muted" aria-hidden="true" />
              )}
              {conversation.automationMode === "automatic" ? "Modo automático" : "Modo humano"}
            </p>
            <p className="mt-1 text-[0.6875rem] leading-relaxed text-muted">
              {conversation.automationMode === "automatic"
                ? "n8n y la IA pueden proponer respuestas, siempre sujetas a aprobación humana."
                : "En modo humano n8n/IA no responde. Solo tú escribes a este contacto."}
            </p>
          </div>
          <Toggle
            checked={conversation.automationMode === "automatic"}
            disabled={busy}
            label="Modo automático (activado) o modo humano (desactivado)"
            onChange={(checked) => onPatch({ automationMode: checked ? "automatic" : "human" })}
          />
        </div>
      </div>
    </section>
  );
}
