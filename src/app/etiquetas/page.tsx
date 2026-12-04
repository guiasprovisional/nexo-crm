"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Pencil, Plus, Tags, Trash2 } from "lucide-react";
import type { LabelView } from "@/lib/contracts";
import { AppShell } from "@/components/AppShell";
import { fetchApi, jsonRequest } from "@/components/api";
import { ConfirmDialog, EmptyState, ErrorBanner, LoadingState, Modal, PageHeader } from "@/components/ui";

function messageFrom(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export default function EtiquetasPage() {
  const [labels, setLabels] = useState<LabelView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<LabelView | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [color, setColor] = useState("#0866FF");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<LabelView | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await fetchApi<LabelView[]>("/api/labels");
      setLabels(list);
      setError(null);
    } catch (loadError) {
      setError(messageFrom(loadError, "No se pudieron cargar las etiquetas."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function openForm(label?: LabelView) {
    setEditing(label ?? null);
    setName(label?.name ?? "");
    setColor(label?.color ?? "#0866FF");
    setFormError(null);
    setShowForm(true);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || saving || !/^#[0-9a-fA-F]{6}$/.test(color)) return;
    setSaving(true);
    setFormError(null);
    try {
      if (editing) {
        const updated = await fetchApi<LabelView>(
          `/api/labels/${editing.id}`,
          jsonRequest("PATCH", { name: name.trim(), color }),
        );
        setLabels((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      } else {
        const created = await fetchApi<LabelView>("/api/labels", jsonRequest("POST", { name: name.trim(), color }));
        setLabels((current) => [...current, created].sort((a, b) => a.name.localeCompare(b.name, "es")));
      }
      setShowForm(false);
      setEditing(null);
    } catch (saveError) {
      setFormError(messageFrom(saveError, "No se pudo guardar la etiqueta."));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await fetchApi<{ id: string; deleted: boolean }>(`/api/labels/${toDelete.id}`, { method: "DELETE" });
      setLabels((current) => current.filter((item) => item.id !== toDelete.id));
      setToDelete(null);
    } catch (deleteError) {
      setError(messageFrom(deleteError, "No se pudo eliminar la etiqueta."));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <AppShell>
      <PageHeader
        eyebrow="Organización"
        title="Etiquetas"
        description="Clasifica conversaciones con etiquetas compartidas por todo el equipo."
      >
        <button type="button" onClick={() => openForm()} className="btn-primary">
          <Plus size={15} strokeWidth={1.75} aria-hidden="true" />
          Nueva etiqueta
        </button>
      </PageHeader>

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading ? <LoadingState label="Cargando etiquetas…" /> : null}

      {!loading && (
        labels.length === 0 ? (
          <div className="surface">
            <EmptyState
              icon={Tags}
              title="No hay etiquetas todavía"
              description="Crea la primera para clasificar conversaciones por tema, urgencia o tipo de cliente."
              action={
                <button type="button" onClick={() => openForm()} className="btn-secondary">
                  <Plus size={15} strokeWidth={1.75} aria-hidden="true" />
                  Nueva etiqueta
                </button>
              }
            />
          </div>
        ) : (
          <>
            <p className="eyebrow mb-4">
              {labels.length} {labels.length === 1 ? "etiqueta" : "etiquetas"}
            </p>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {labels.map((label) => (
                <li key={label.id} className="surface flex items-center gap-3 p-4">
                  <span
                    className="size-3 shrink-0 rounded-full ring-1 ring-inset ring-border"
                    style={{ background: label.color }}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-text">{label.name}</p>
                    <p className="font-mono text-[0.625rem] uppercase text-muted">{label.color}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openForm(label)}
                    aria-label={`Editar etiqueta ${label.name}`}
                    className="rounded-md p-1.5 text-muted hover:bg-surface-3 hover:text-text"
                  >
                    <Pencil size={14} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setToDelete(label)}
                    aria-label={`Eliminar etiqueta ${label.name}`}
                    className="rounded-md p-1.5 text-muted hover:bg-danger/5 hover:text-danger"
                  >
                    <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )
      )}

      {showForm ? (
        <Modal
          title={editing ? "Editar etiqueta" : "Nueva etiqueta"}
          description="El nombre es lo que verás en cada conversación; el color ayuda a distinguirla."
          onClose={() => setShowForm(false)}
        >
          <form onSubmit={submit} className="space-y-4">
            <div>
              <label htmlFor="etiqueta-nombre" className="label">
                Nombre *
              </label>
              <input
                id="etiqueta-nombre"
                className="input"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={60}
                placeholder="Facturación"
                required
              />
            </div>
            <div>
              <label htmlFor="etiqueta-color" className="label">
                Color
              </label>
              <div className="flex items-center gap-3">
                <input
                  id="etiqueta-color"
                  type="color"
                  className="size-10 cursor-pointer rounded-lg border border-border bg-surface p-1"
                  value={color}
                  onChange={(event) => setColor(event.target.value)}
                />
                <span className="font-mono text-xs uppercase text-muted">{color}</span>
              </div>
            </div>
            {formError ? <p role="alert" className="text-[0.8125rem] text-danger">{formError}</p> : null}
            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <button type="button" onClick={() => setShowForm(false)} className="btn-secondary" disabled={saving}>
                Cancelar
              </button>
              <button type="submit" className="btn-primary" disabled={saving || !name.trim()}>
                {saving ? "Guardando…" : editing ? "Guardar cambios" : "Crear etiqueta"}
              </button>
            </div>
          </form>
        </Modal>
      ) : null}

      {toDelete ? (
        <ConfirmDialog
          title="Eliminar etiqueta"
          description={`La etiqueta "${toDelete.name}" dejará de estar disponible para las conversaciones.`}
          confirmLabel="Eliminar etiqueta"
          busy={deleting}
          onConfirm={() => void remove()}
          onCancel={() => setToDelete(null)}
        />
      ) : null}
    </AppShell>
  );
}
