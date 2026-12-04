"use client";

import { useState, type FormEvent } from "react";
import {
  AtSign,
  CalendarDays,
  CircleDollarSign,
  MessagesSquare,
  Pencil,
  Phone,
  Trash2,
  X,
} from "lucide-react";
import type { AgentView, ContactView, OpportunityView } from "@/lib/contracts";
import { fetchApi, jsonRequest } from "../api";
import { InternalNotes } from "../InternalNotes";
import { OpportunityForm } from "../OpportunityForm";
import { Badge } from "../ui";
import type { ContactSaveResult } from "./ContactForm";

function displayValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

type Props = {
  contact: ContactView;
  stageOptions: string[];
  contacts: ContactView[];
  agents: AgentView[];
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onSaved: (result: ContactSaveResult) => void;
  onOpportunityCreated: (opportunity: OpportunityView) => void;
};

export function ContactDetails({
  contact,
  stageOptions,
  contacts,
  agents,
  onClose,
  onEdit,
  onDelete,
  onSaved,
  onOpportunityCreated,
}: Props) {
  const [stage, setStage] = useState(contact.lifecycleStage);
  const [savingStage, setSavingStage] = useState(false);
  const [stageError, setStageError] = useState<string | null>(null);
  const [showOpportunity, setShowOpportunity] = useState(false);
  const [createdOpportunity, setCreatedOpportunity] = useState(false);

  const attributes = Object.entries(contact.attributes);
  const created = new Date(contact.createdAt);
  const createdLabel = Number.isNaN(created.getTime())
    ? "—"
    : new Intl.DateTimeFormat("es", { day: "2-digit", month: "short", year: "numeric" }).format(created);

  async function saveStage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = stage.trim();
    if (!next || next === contact.lifecycleStage || savingStage) return;
    setSavingStage(true);
    setStageError(null);
    try {
      const result = await fetchApi<ContactSaveResult>(
        `/api/contacts/${contact.id}`,
        jsonRequest("PATCH", { lifecycleStage: next }),
      );
      onSaved(result);
    } catch (error) {
      setStageError(error instanceof Error ? error.message : "No se pudo actualizar la etapa.");
    } finally {
      setSavingStage(false);
    }
  }

  return (
    <aside className="surface flex min-h-0 w-full flex-col overflow-hidden xl:w-[360px]" aria-label={`Ficha de ${contact.displayName}`}>
      <div className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-4">
        <h2 className="text-sm font-semibold text-navy">Ficha del contacto</h2>
        <button
          type="button"
          onClick={onEdit}
          aria-label="Editar contacto"
          className="ml-auto rounded-md p-1.5 text-muted hover:bg-surface-3 hover:text-text"
        >
          <Pencil size={15} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={onDelete}
          aria-label="Eliminar contacto"
          className="rounded-md p-1.5 text-muted hover:bg-danger/5 hover:text-danger"
        >
          <Trash2 size={15} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar ficha del contacto"
          className="rounded-md p-1.5 text-muted hover:bg-surface-3 hover:text-text"
        >
          <X size={17} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 py-5">
        <div>
          <p className="font-display text-lg font-semibold text-navy">{contact.displayName}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge>{contact.lifecycleStage}</Badge>
            {createdOpportunity ? <Badge tone="success">Oportunidad creada</Badge> : null}
          </div>
        </div>

        <form onSubmit={saveStage} className="surface-2 p-3">
          <label htmlFor={`etapa-${contact.id}`} className="label">
            Etapa del ciclo de vida
          </label>
          <div className="flex gap-2">
            <input
              id={`etapa-${contact.id}`}
              className="input"
              list={`etapas-${contact.id}`}
              value={stage}
              onChange={(event) => setStage(event.target.value)}
              maxLength={60}
            />
            <datalist id={`etapas-${contact.id}`}>
              {stageOptions.map((option) => (
                <option key={option} value={option} />
              ))}
            </datalist>
            <button
              type="submit"
              className="btn-secondary shrink-0"
              disabled={savingStage || !stage.trim() || stage.trim() === contact.lifecycleStage}
            >
              {savingStage ? "Guardando" : "Guardar"}
            </button>
          </div>
          {stageError ? <p className="mt-2 text-[0.75rem] text-danger">{stageError}</p> : null}
        </form>

        <dl className="space-y-3 text-sm">
          <div className="flex items-start gap-2">
            <AtSign size={15} strokeWidth={1.75} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" />
            <div className="min-w-0">
              <dt className="text-xs text-muted">Correo</dt>
              <dd className="break-all font-mono text-[0.75rem] text-text">{contact.email ?? "Sin correo"}</dd>
            </div>
          </div>
          <div className="flex items-start gap-2">
            <Phone size={15} strokeWidth={1.75} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" />
            <div className="min-w-0">
              <dt className="text-xs text-muted">Teléfono</dt>
              <dd className="break-all font-mono text-[0.75rem] text-text">{contact.phone ?? "Sin teléfono"}</dd>
            </div>
          </div>
          <div className="flex items-start gap-2">
            <MessagesSquare size={15} strokeWidth={1.75} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" />
            <div>
              <dt className="text-xs text-muted">Conversaciones</dt>
              <dd className="tabular text-text">{contact.conversationCount}</dd>
            </div>
          </div>
          <div className="flex items-start gap-2">
            <CalendarDays size={15} strokeWidth={1.75} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" />
            <div>
              <dt className="text-xs text-muted">Alta</dt>
              <dd className="text-text">{createdLabel}</dd>
            </div>
          </div>
        </dl>

        <section aria-labelledby="atributos-contacto">
          <h3 id="atributos-contacto" className="eyebrow mb-3">
            Atributos personalizados
          </h3>
          {attributes.length === 0 ? (
            <p className="text-[0.8125rem] text-muted">Este contacto aún no tiene atributos personalizados.</p>
          ) : (
            <dl className="space-y-2">
              {attributes.map(([key, value]) => (
                <div key={key} className="rounded-lg bg-surface-3 px-3 py-2">
                  <dt className="font-mono text-[0.625rem] uppercase tracking-wide text-muted">{key}</dt>
                  <dd className="mt-0.5 break-words font-mono text-[0.75rem] text-text">{displayValue(value)}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>

        <InternalNotes contactId={contact.id} />

        <button type="button" onClick={() => setShowOpportunity(true)} className="btn-primary w-full">
          <CircleDollarSign size={16} strokeWidth={1.75} aria-hidden="true" />
          Crear oportunidad
        </button>
      </div>

      {showOpportunity ? (
        <OpportunityForm
          contacts={contacts}
          agents={agents}
          initialContactId={contact.id}
          onClose={() => setShowOpportunity(false)}
          onCreated={(opportunity) => {
            setShowOpportunity(false);
            setCreatedOpportunity(true);
            onOpportunityCreated(opportunity);
          }}
        />
      ) : null}
    </aside>
  );
}
