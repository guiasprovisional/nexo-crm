"use client";

import clsx from "clsx";
import {
  type AgentView,
  type AutomationMode,
  type ConversationStatus,
  type ConversationView,
  type LabelView,
  type Priority,
} from "@/lib/contracts";
import { PRIORITY_LABEL } from "./format";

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
      <h3 id="gestion-conversacion" className="eyebrow">
        Gestión
      </h3>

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

    </section>
  );
}
