"use client";

import { useState, type FormEvent } from "react";
import { OPPORTUNITY_STAGES, type AgentView, type ContactView, type OpportunityStage, type OpportunityView } from "@/lib/contracts";
import { fetchApi, jsonRequest } from "./api";
import { Modal } from "./ui";
import { STAGE_LABEL } from "./pipeline/stages";

type Props = {
  contacts: ContactView[];
  agents: AgentView[];
  initialContactId?: string;
  onClose: () => void;
  onCreated: (opportunity: OpportunityView) => void;
};

export function OpportunityForm({ contacts, agents, initialContactId, onClose, onCreated }: Props) {
  const [contactId, setContactId] = useState(initialContactId ?? "");
  const [title, setTitle] = useState("");
  const [stage, setStage] = useState<OpportunityStage>("new");
  const [value, setValue] = useState("");
  const [currency, setCurrency] = useState("MXN");
  const [ownerAgentId, setOwnerAgentId] = useState("");
  const [expectedCloseAt, setExpectedCloseAt] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!contactId || !title.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      const created = await fetchApi<OpportunityView>(
        "/api/opportunities",
        jsonRequest("POST", {
          contactId,
          title: title.trim(),
          stage,
          value: Number(value) || 0,
          currency: currency.trim().toUpperCase(),
          ownerAgentId: ownerAgentId || null,
          expectedCloseAt: expectedCloseAt
            ? new Date(`${expectedCloseAt}T12:00:00.000Z`).toISOString()
            : null,
          notes: notes.trim() || null,
        }),
      );
      onCreated(created);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "No se pudo crear la oportunidad.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Nueva oportunidad"
      description="Vincula la oportunidad a un contacto real del directorio."
      onClose={onClose}
      wide
    >
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="opp-contacto" className="label">
              Contacto *
            </label>
            <select
              id="opp-contacto"
              className="input"
              value={contactId}
              onChange={(event) => setContactId(event.target.value)}
              required
            >
              <option value="">Selecciona un contacto</option>
              {contacts.map((contact) => (
                <option key={contact.id} value={contact.id}>
                  {contact.displayName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="opp-titulo" className="label">
              Título *
            </label>
            <input
              id="opp-titulo"
              className="input"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Renovación de plan anual"
              maxLength={160}
              required
            />
          </div>
          <div>
            <label htmlFor="opp-etapa" className="label">
              Etapa
            </label>
            <select
              id="opp-etapa"
              className="input"
              value={stage}
              onChange={(event) => setStage(event.target.value as OpportunityStage)}
            >
              {OPPORTUNITY_STAGES.map((item) => (
                <option key={item} value={item}>
                  {STAGE_LABEL[item]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="opp-valor" className="label">
              Valor
            </label>
            <div className="flex gap-2">
              <input
                id="opp-valor"
                type="number"
                min="0"
                step="0.01"
                className="input"
                value={value}
                onChange={(event) => setValue(event.target.value)}
                placeholder="0"
              />
              <input
                aria-label="Moneda (código de tres letras)"
                className="input w-24 uppercase"
                value={currency}
                onChange={(event) => setCurrency(event.target.value)}
                maxLength={3}
                required
              />
            </div>
          </div>
          <div>
            <label htmlFor="opp-responsable" className="label">
              Responsable
            </label>
            <select
              id="opp-responsable"
              className="input"
              value={ownerAgentId}
              onChange={(event) => setOwnerAgentId(event.target.value)}
            >
              <option value="">Sin asignar</option>
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.displayName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="opp-cierre" className="label">
              Cierre previsto
            </label>
            <input
              id="opp-cierre"
              type="date"
              className="input"
              value={expectedCloseAt}
              onChange={(event) => setExpectedCloseAt(event.target.value)}
            />
          </div>
        </div>

        <div>
          <label htmlFor="opp-notas" className="label">
            Notas
          </label>
          <textarea
            id="opp-notas"
            rows={3}
            className="input resize-y py-2"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Contexto de la negociación"
            maxLength={4000}
          />
        </div>

        {error ? <p role="alert" className="text-[0.8125rem] text-danger">{error}</p> : null}

        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <button type="button" onClick={onClose} className="btn-secondary" disabled={saving}>
            Cancelar
          </button>
          <button type="submit" className="btn-primary" disabled={saving || !contactId || !title.trim()}>
            {saving ? "Creando…" : "Crear oportunidad"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
