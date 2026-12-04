"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { LockKeyhole, Plus, StickyNote, Trash2 } from "lucide-react";
import type { NoteView } from "@/lib/contracts";
import { fetchApi, jsonRequest } from "./api";
import { ConfirmDialog, ErrorBanner } from "./ui";
import { relativeTime } from "./inbox/format";

function messageFrom(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

/** Notas de equipo: viven en la BD y jamás se envían al contacto. */
export function InternalNotes({ contactId }: { contactId: string }) {
  const [notes, setNotes] = useState<NoteView[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<NoteView | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await fetchApi<NoteView[]>(`/api/contacts/${contactId}/notes`);
      setNotes(Array.isArray(list) ? list : []);
      setError(null);
    } catch (loadError) {
      setError(messageFrom(loadError, "No se pudieron cargar las notas internas."));
    } finally {
      setLoading(false);
    }
  }, [contactId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = draft.trim();
    if (!body || saving) return;
    setSaving(true);
    setError(null);
    try {
      const created = await fetchApi<NoteView>(
        `/api/contacts/${contactId}/notes`,
        jsonRequest("POST", { body }),
      );
      setNotes((current) => [created, ...current.filter((item) => item.id !== created.id)]);
      setDraft("");
    } catch (saveError) {
      setError(messageFrom(saveError, "No se pudo guardar la nota."));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!toDelete) return;
    setSaving(true);
    try {
      await fetchApi<{ id: string; deleted: boolean }>(`/api/notes/${toDelete.id}`, { method: "DELETE" });
      setNotes((current) => current.filter((item) => item.id !== toDelete.id));
      setToDelete(null);
      setError(null);
    } catch (deleteError) {
      setError(messageFrom(deleteError, "No se pudo eliminar la nota."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="notas-internas">
      <div className="mb-2 flex items-center gap-2">
        <h3 id="notas-internas" className="eyebrow">
          Notas internas
        </h3>
        <span className="tabular text-[0.6875rem] text-muted">{notes.length}</span>
      </div>

      <div className="mb-3 flex items-start gap-2 rounded-lg border border-border bg-surface-2 px-3 py-2 text-[0.6875rem] leading-relaxed text-muted">
        <LockKeyhole size={13} strokeWidth={1.75} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
        <p>
          <strong className="font-semibold text-text">Solo para tu equipo.</strong> Estas notas nunca se envían al
          contacto ni aparecen en el hilo del cliente.
        </p>
      </div>

      {error ? <ErrorBanner message={error} /> : null}

      <form onSubmit={submit} className="space-y-2">
        <label htmlFor={`nota-${contactId}`} className="sr-only">
          Escribe una nota interna
        </label>
        <textarea
          id={`nota-${contactId}`}
          rows={3}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Contexto para el equipo: preferencias, acuerdos, seguimiento…"
          className="input resize-y py-2 text-[0.8125rem]"
        />
        <button type="submit" disabled={saving || draft.trim().length === 0} className="btn-secondary w-full">
          <Plus size={14} strokeWidth={1.75} aria-hidden="true" />
          {saving ? "Guardando…" : "Añadir nota interna"}
        </button>
      </form>

      {loading ? (
        <p className="mt-4 text-[0.75rem] text-muted">Cargando notas…</p>
      ) : notes.length === 0 ? (
        <p className="mt-4 flex items-center gap-2 text-[0.75rem] text-muted">
          <StickyNote size={14} strokeWidth={1.75} aria-hidden="true" />
          Sin notas todavía.
        </p>
      ) : (
        <ul className="mt-4 space-y-2" aria-label="Notas internas del contacto">
          {notes.map((note) => (
            <li key={note.id} className="surface-2 p-3">
              <div className="flex items-start gap-2">
                <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-[0.75rem] leading-relaxed text-text">
                  {note.body}
                </p>
                <button
                  type="button"
                  onClick={() => setToDelete(note)}
                  aria-label="Eliminar nota interna"
                  className="shrink-0 rounded p-1 text-muted hover:bg-danger/5 hover:text-danger"
                >
                  <Trash2 size={13} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </div>
              <p className="mt-2 text-[0.625rem] text-muted">
                {note.authorName} · {relativeTime(note.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      )}

      {toDelete ? (
        <ConfirmDialog
          title="Eliminar nota interna"
          description="La nota desaparecerá del historial del equipo. Esta acción no se puede deshacer."
          confirmLabel="Eliminar nota"
          busy={saving}
          onConfirm={() => void remove()}
          onCancel={() => setToDelete(null)}
        />
      ) : null}
    </section>
  );
}
