"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { BookOpen, Pencil, Plus, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { fetchApi, jsonRequest } from "@/components/api";
import { ConfirmDialog, EmptyState, ErrorBanner, LoadingState, Modal, PageHeader } from "@/components/ui";

type Settings = { personality: string; instructions: string; canEdit: boolean };
type Entry = { id: string; title: string; text: string; updatedAt: string };

function messageFrom(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export default function AsistentePage() {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [canEdit, setCanEdit] = useState(false);

  const [personality, setPersonality] = useState("");
  const [instructions, setInstructions] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const [entries, setEntries] = useState<Entry[]>([]);
  const [editing, setEditing] = useState<Entry | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [savingEntry, setSavingEntry] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<Entry | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [settings, knowledge] = await Promise.all([
        fetchApi<Settings>("/api/assistant"),
        fetchApi<{ entries: Entry[]; canEdit: boolean }>("/api/knowledge"),
      ]);
      setPersonality(settings.personality);
      setInstructions(settings.instructions);
      setCanEdit(settings.canEdit);
      setEntries(knowledge.entries);
      setLoadError(null);
    } catch (error) {
      setLoadError(messageFrom(error, "No se pudo cargar el asistente."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit || savingSettings) return;
    setSavingSettings(true);
    setSettingsError(null);
    setSaved(false);
    try {
      const next = await fetchApi<Settings>("/api/assistant", jsonRequest("PUT", { personality, instructions }));
      setPersonality(next.personality);
      setInstructions(next.instructions);
      setSaved(true);
    } catch (error) {
      setSettingsError(messageFrom(error, "No se pudieron guardar los cambios."));
    } finally {
      setSavingSettings(false);
    }
  }

  function openForm(entry?: Entry) {
    setEditing(entry ?? null);
    setTitle(entry?.title ?? "");
    setText(entry?.text ?? "");
    setFormError(null);
    setShowForm(true);
  }

  async function saveEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!title.trim() || !text.trim() || savingEntry) return;
    setSavingEntry(true);
    setFormError(null);
    try {
      const entry = await fetchApi<Entry>(
        editing ? `/api/knowledge/${editing.id}` : "/api/knowledge",
        jsonRequest(editing ? "PATCH" : "POST", { title, text }),
      );
      setEntries((current) => [entry, ...current.filter((item) => item.id !== entry.id)]);
      setShowForm(false);
    } catch (error) {
      setFormError(messageFrom(error, "No se pudo guardar la entrada."));
    } finally {
      setSavingEntry(false);
    }
  }

  async function removeEntry() {
    if (!toDelete) return;
    setDeleting(true);
    setListError(null);
    try {
      await fetchApi<{ id: string }>(`/api/knowledge/${toDelete.id}`, { method: "DELETE" });
      setEntries((current) => current.filter((item) => item.id !== toDelete.id));
    } catch (error) {
      setListError(messageFrom(error, "No se pudo eliminar la entrada."));
    } finally {
      setToDelete(null);
      setDeleting(false);
    }
  }

  return (
    <AppShell>
      <PageHeader
        eyebrow="Inteligencia artificial"
        title="Asistente"
        description="Define cómo debe responder la IA y qué sabe de tu negocio. Se usa en el copiloto y en las respuestas propuestas, que siempre pasan por aprobación."
      />

      {loadError ? <ErrorBanner message={loadError} onRetry={() => void load()} /> : null}
      {loading ? <LoadingState label="Cargando asistente…" /> : null}

      {!loading && !loadError ? (
        <div className="space-y-10">
          {!canEdit ? (
            <p className="surface-2 p-3 text-[0.8125rem] text-muted">
              Solo el propietario o un administrador pueden hacer cambios. Puedes consultar la configuración.
            </p>
          ) : null}

          <section aria-labelledby="titulo-personalidad">
            <h2 id="titulo-personalidad" className="text-xl font-semibold text-text">
              Instrucciones y personalidad
            </h2>
            <form onSubmit={saveSettings} className="surface mt-4 space-y-4 p-5">
              <div>
                <label htmlFor="asistente-personalidad" className="label">
                  Personalidad
                </label>
                <textarea
                  id="asistente-personalidad"
                  className="input min-h-20 py-2"
                  value={personality}
                  onChange={(event) => {
                    setPersonality(event.target.value);
                    setSaved(false);
                  }}
                  maxLength={500}
                  readOnly={!canEdit}
                  placeholder="Cercano, paciente y directo. Tutea al cliente."
                />
              </div>
              <div>
                <label htmlFor="asistente-instrucciones" className="label">
                  Instrucciones
                </label>
                <textarea
                  id="asistente-instrucciones"
                  className="input min-h-36 py-2"
                  value={instructions}
                  onChange={(event) => {
                    setInstructions(event.target.value);
                    setSaved(false);
                  }}
                  maxLength={3000}
                  readOnly={!canEdit}
                  placeholder="Si preguntan por precios, ofrece una llamada. No prometas descuentos."
                />
              </div>
              {settingsError ? <p role="alert" className="text-[0.8125rem] text-danger">{settingsError}</p> : null}
              {canEdit ? (
                <div className="flex items-center justify-end gap-3 border-t border-border pt-4">
                  {saved ? <p role="status" className="text-[0.8125rem] text-success">Cambios guardados.</p> : null}
                  <button type="submit" className="btn-primary" disabled={savingSettings}>
                    {savingSettings ? "Guardando…" : "Guardar cambios"}
                  </button>
                </div>
              ) : null}
            </form>
          </section>

          <section aria-labelledby="titulo-conocimiento">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 id="titulo-conocimiento" className="text-xl font-semibold text-text">
                  Base de conocimiento
                </h2>
                <p className="mt-1 max-w-2xl text-sm text-muted">
                  Horarios, precios, políticas. La IA busca por palabras: usa en cada entrada los términos que
                  escribirían tus clientes. Sin coincidencias no propone respuesta automática.
                </p>
              </div>
              {canEdit ? (
                <button type="button" onClick={() => openForm()} className="btn-primary">
                  <Plus size={15} strokeWidth={1.75} aria-hidden="true" />
                  Nueva entrada
                </button>
              ) : null}
            </div>

            {listError ? <div className="mt-4"><ErrorBanner message={listError} /></div> : null}

            {entries.length === 0 ? (
              <div className="surface mt-4">
                <EmptyState
                  icon={BookOpen}
                  title="Aún no hay entradas"
                  description="Añade la primera para que la IA responda con datos reales de tu negocio."
                />
              </div>
            ) : (
              <ul className="mt-4 space-y-3">
                {entries.map((entry) => (
                  <li key={entry.id} className="surface flex items-start gap-3 p-4">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-text">{entry.title}</p>
                      <p className="mt-1 line-clamp-3 whitespace-pre-line text-[0.8125rem] text-muted">{entry.text}</p>
                    </div>
                    {canEdit ? (
                      <>
                        <button
                          type="button"
                          onClick={() => openForm(entry)}
                          aria-label={`Editar ${entry.title}`}
                          className="rounded-md p-1.5 text-muted hover:bg-surface-3 hover:text-accent"
                        >
                          <Pencil size={14} strokeWidth={1.75} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setToDelete(entry)}
                          aria-label={`Eliminar ${entry.title}`}
                          className="rounded-md p-1.5 text-muted hover:bg-danger/5 hover:text-danger"
                        >
                          <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
                        </button>
                      </>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : null}

      {showForm ? (
        <Modal
          wide
          title={editing ? "Editar entrada" : "Nueva entrada"}
          description="Un tema por entrada funciona mejor."
          onClose={() => setShowForm(false)}
        >
          <form onSubmit={saveEntry} className="space-y-4">
            <div>
              <label htmlFor="entrada-titulo" className="label">
                Título *
              </label>
              <input
                id="entrada-titulo"
                className="input"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={120}
                placeholder="Horarios de atención"
                required
              />
            </div>
            <div>
              <label htmlFor="entrada-contenido" className="label">
                Contenido *
              </label>
              <textarea
                id="entrada-contenido"
                className="input min-h-44 py-2"
                value={text}
                onChange={(event) => setText(event.target.value)}
                maxLength={4000}
                required
              />
            </div>
            {formError ? <p role="alert" className="text-[0.8125rem] text-danger">{formError}</p> : null}
            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <button type="button" onClick={() => setShowForm(false)} className="btn-secondary" disabled={savingEntry}>
                Cancelar
              </button>
              <button type="submit" className="btn-primary" disabled={savingEntry || !title.trim() || !text.trim()}>
                {savingEntry ? "Guardando…" : editing ? "Guardar cambios" : "Crear entrada"}
              </button>
            </div>
          </form>
        </Modal>
      ) : null}

      {toDelete ? (
        <ConfirmDialog
          title="Eliminar entrada"
          description={`"${toDelete.title}" dejará de usarse en las respuestas de la IA.`}
          confirmLabel="Eliminar entrada"
          busy={deleting}
          onConfirm={() => void removeEntry()}
          onCancel={() => setToDelete(null)}
        />
      ) : null}
    </AppShell>
  );
}
