"use client";

import { useState, type FormEvent } from "react";
import type { ContactView } from "@/lib/contracts";
import { fetchApi, jsonRequest } from "../api";
import { Modal } from "../ui";

export type ContactSaveResult = { contact: ContactView; possibleDuplicates: string[] };

type Props = {
  contact?: ContactView | null;
  stageOptions: string[];
  onClose: () => void;
  onSaved: (result: ContactSaveResult) => void;
};

export function ContactForm({ contact, stageOptions, onClose, onSaved }: Props) {
  const [displayName, setDisplayName] = useState(contact?.displayName ?? "");
  const [email, setEmail] = useState(contact?.email ?? "");
  const [phone, setPhone] = useState(contact?.phone ?? "");
  const [lifecycleStage, setLifecycleStage] = useState(contact?.lifecycleStage ?? "lead");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!displayName.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      const payload = {
        displayName: displayName.trim(),
        email: email.trim(),
        phone: phone.trim(),
        lifecycleStage: lifecycleStage.trim() || "lead",
      };
      const result = contact
        ? await fetchApi<ContactSaveResult>(
            `/api/contacts/${contact.id}`,
            jsonRequest("PATCH", payload),
          )
        : await fetchApi<ContactSaveResult>("/api/contacts", jsonRequest("POST", payload));
      onSaved(result);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "No se pudo guardar el contacto.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title={contact ? "Editar contacto" : "Nuevo contacto"}
      description={
        contact
          ? "Actualiza los datos de la ficha. Los cambios se guardan en el directorio."
          : "Añade una persona al directorio. Si hay coincidencias, te avisaremos antes de seguir."
      }
      onClose={onClose}
    >
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label htmlFor="contacto-nombre" className="label">
            Nombre *
          </label>
          <input
            id="contacto-nombre"
            className="input"
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            placeholder="Nombre y apellido"
            maxLength={160}
            required
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="contacto-email" className="label">
              Correo
            </label>
            <input
              id="contacto-email"
              type="email"
              className="input"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="nombre@empresa.com"
            />
          </div>
          <div>
            <label htmlFor="contacto-telefono" className="label">
              Teléfono
            </label>
            <input
              id="contacto-telefono"
              className="input"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              placeholder="+52 55 1234 5678"
              maxLength={60}
            />
          </div>
        </div>
        <div>
          <label htmlFor="contacto-etapa" className="label">
            Etapa del ciclo de vida
          </label>
          <input
            id="contacto-etapa"
            className="input"
            list="etapas-contacto"
            value={lifecycleStage}
            onChange={(event) => setLifecycleStage(event.target.value)}
            maxLength={60}
          />
          <datalist id="etapas-contacto">
            {stageOptions.map((stage) => (
              <option key={stage} value={stage} />
            ))}
          </datalist>
        </div>

        {error ? <p role="alert" className="text-[0.8125rem] text-danger">{error}</p> : null}

        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <button type="button" onClick={onClose} className="btn-secondary" disabled={saving}>
            Cancelar
          </button>
          <button type="submit" className="btn-primary" disabled={saving || !displayName.trim()}>
            {saving ? "Guardando…" : contact ? "Guardar cambios" : "Crear contacto"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
