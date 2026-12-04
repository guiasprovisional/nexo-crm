"use client";

import { useCallback, useEffect, useState } from "react";
import { Columns3, Plus, Trash2 } from "lucide-react";
import {
  OPPORTUNITY_STAGES,
  type AgentView,
  type ContactView,
  type OpportunityStage,
  type OpportunityView,
} from "@/lib/contracts";
import { AppShell } from "@/components/AppShell";
import { OpportunityForm } from "@/components/OpportunityForm";
import { fetchApi, jsonRequest } from "@/components/api";
import { STAGE_LABEL } from "@/components/pipeline/stages";
import { Badge, ConfirmDialog, EmptyState, ErrorBanner, LoadingState, PageHeader } from "@/components/ui";

function messageFrom(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function formatValue(value: number, currency: string): string {
  try {
    return new Intl.NumberFormat("es-MX", { style: "currency", currency, maximumFractionDigits: 0 }).format(value);
  } catch {
    return `${value} ${currency}`;
  }
}

export default function PipelinePage() {
  const [opportunities, setOpportunities] = useState<OpportunityView[]>([]);
  const [contacts, setContacts] = useState<ContactView[]>([]);
  const [agents, setAgents] = useState<AgentView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [patchingId, setPatchingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [toDelete, setToDelete] = useState<OpportunityView | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [list, contactList, agentList] = await Promise.all([
        fetchApi<OpportunityView[]>("/api/opportunities"),
        fetchApi<ContactView[]>("/api/contacts?limit=500"),
        fetchApi<AgentView[]>("/api/agents"),
      ]);
      setOpportunities(list);
      setContacts(contactList);
      setAgents(agentList);
      setError(null);
    } catch (loadError) {
      setError(messageFrom(loadError, "No se pudo cargar el pipeline."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function changeStage(id: string, stage: OpportunityStage) {
    const current = opportunities.find((item) => item.id === id);
    if (!current || current.stage === stage || patchingId) return;
    setPatchingId(id);
    setError(null);
    try {
      const updated = await fetchApi<OpportunityView>(
        `/api/opportunities/${id}`,
        jsonRequest("PATCH", { stage }),
      );
      setOpportunities((items) => items.map((item) => (item.id === id ? updated : item)));
      setNotice(`${updated.title} → ${STAGE_LABEL[stage]}`);
    } catch (patchError) {
      setError(messageFrom(patchError, "No se pudo cambiar la etapa."));
    } finally {
      setPatchingId(null);
    }
  }

  async function remove() {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await fetchApi<{ id: string; deleted: boolean }>(`/api/opportunities/${toDelete.id}`, {
        method: "DELETE",
      });
      setOpportunities((items) => items.filter((item) => item.id !== toDelete.id));
      setToDelete(null);
      setNotice("Oportunidad eliminada.");
    } catch (deleteError) {
      setError(messageFrom(deleteError, "No se pudo eliminar la oportunidad."));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <AppShell>
      <PageHeader
        eyebrow="Ventas"
        title="Pipeline"
        description="Cada oportunidad nace de un contacto real. Cambia la etapa para moverla columna por columna."
      >
        <button type="button" onClick={() => setShowForm(true)} className="btn-primary">
          <Plus size={15} strokeWidth={1.75} aria-hidden="true" />
          Nueva oportunidad
        </button>
      </PageHeader>

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {notice ? <p className="mb-4 text-[0.8125rem] text-success">{notice}</p> : null}
      {loading ? <LoadingState label="Cargando pipeline…" /> : null}

      {!loading && (
        opportunities.length === 0 ? (
          <div className="surface">
            <EmptyState
              icon={Columns3}
              title="El pipeline está vacío"
              description="Crea la primera oportunidad a partir de un contacto del directorio."
              action={
                <button type="button" onClick={() => setShowForm(true)} className="btn-secondary">
                  <Plus size={15} strokeWidth={1.75} aria-hidden="true" />
                  Nueva oportunidad
                </button>
              }
            />
          </div>
        ) : (
          <div className="-mx-4 overflow-x-auto px-4 pb-4 sm:mx-0 sm:px-0">
            <div className="flex min-w-max items-start gap-4">
              {OPPORTUNITY_STAGES.map((stage) => {
                const items = opportunities.filter((item) => item.stage === stage);
                return (
                  <section
                    key={stage}
                    className="flex w-[268px] shrink-0 flex-col rounded-xl border border-border bg-surface-2"
                    aria-label={`Etapa ${STAGE_LABEL[stage]}`}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={(event) => {
                      event.preventDefault();
                      void changeStage(event.dataTransfer.getData("text/plain") as OpportunityStage, stage);
                    }}
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-3">
                      <h2 className="text-[0.8125rem] font-semibold text-navy">{STAGE_LABEL[stage]}</h2>
                      <Badge className="tabular !px-2 !py-0.5 !text-[0.625rem]">{items.length}</Badge>
                    </div>
                    <div className="space-y-2 p-2">
                      {items.length === 0 ? (
                        <p className="px-2 py-6 text-center text-[0.75rem] text-muted">
                          Arrastra una oportunidad aquí o cambia su etapa.
                        </p>
                      ) : (
                        items.map((item) => (
                          <article
                            key={item.id}
                            draggable
                            onDragStart={(event) => event.dataTransfer.setData("text/plain", item.id)}
                            className="cursor-grab rounded-lg border border-border bg-surface p-3 shadow-sm active:cursor-grabbing"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <h3 className="min-w-0 text-[0.8125rem] font-semibold leading-snug text-text">
                                {item.title}
                              </h3>
                              <button
                                type="button"
                                onClick={() => setToDelete(item)}
                                aria-label={`Eliminar oportunidad ${item.title}`}
                                className="shrink-0 rounded p-1 text-muted hover:bg-danger/5 hover:text-danger"
                              >
                                <Trash2 size={13} strokeWidth={1.75} aria-hidden="true" />
                              </button>
                            </div>
                            <p className="mt-1.5 truncate text-[0.75rem] text-muted">{item.contactName}</p>
                            <p className="tabular mt-2 font-mono text-[0.75rem] font-semibold text-navy">
                              {formatValue(item.value, item.currency)}
                            </p>
                            <label className="sr-only" htmlFor={`etapa-${item.id}`}>
                              Etapa de {item.title}
                            </label>
                            <select
                              id={`etapa-${item.id}`}
                              className="input mt-3 !min-h-8 !py-1 !text-[0.75rem]"
                              value={item.stage}
                              disabled={patchingId === item.id}
                              onChange={(event) => void changeStage(item.id, event.target.value as OpportunityStage)}
                            >
                              {OPPORTUNITY_STAGES.map((option) => (
                                <option key={option} value={option}>
                                  {STAGE_LABEL[option]}
                                </option>
                              ))}
                            </select>
                            {item.notes ? (
                              <p className="mt-2 line-clamp-2 text-[0.6875rem] leading-relaxed text-muted">
                                {item.notes}
                              </p>
                            ) : null}
                          </article>
                        ))
                      )}
                    </div>
                  </section>
                );
              })}
            </div>
          </div>
        )
      )}

      {showForm ? (
        <OpportunityForm
          contacts={contacts}
          agents={agents}
          onClose={() => setShowForm(false)}
          onCreated={(created) => {
            setShowForm(false);
            setOpportunities((items) => [created, ...items.filter((item) => item.id !== created.id)]);
            setNotice(`Oportunidad "${created.title}" creada.`);
          }}
        />
      ) : null}

      {toDelete ? (
        <ConfirmDialog
          title="Eliminar oportunidad"
          description={`Se eliminará "${toDelete.title}" del pipeline. Esta acción no se puede deshacer.`}
          confirmLabel="Eliminar oportunidad"
          busy={deleting}
          onConfirm={() => void remove()}
          onCancel={() => setToDelete(null)}
        />
      ) : null}
    </AppShell>
  );
}
