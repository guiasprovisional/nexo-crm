"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import { AlertTriangle, Plus, Search, Users } from "lucide-react";
import type { AgentView, ContactView, OpportunityView } from "@/lib/contracts";
import { AppShell } from "@/components/AppShell";
import { fetchApi } from "@/components/api";
import { ContactDetails } from "@/components/contacts/ContactDetails";
import { ContactForm, type ContactSaveResult } from "@/components/contacts/ContactForm";
import {
  Badge,
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  LoadingState,
  PageHeader,
} from "@/components/ui";

function messageFrom(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export default function ContactosPage() {
  const [contacts, setContacts] = useState<ContactView[]>([]);
  const [allContacts, setAllContacts] = useState<ContactView[]>([]);
  const [agents, setAgents] = useState<AgentView[]>([]);
  const [selected, setSelected] = useState<ContactView | null>(null);
  const [duplicates, setDuplicates] = useState<ContactView[]>([]);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [stage, setStage] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<ContactView | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query), 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ limit: "500" });
      if (search.trim()) params.set("search", search.trim());
      if (stage) params.set("stage", stage);
      const list = await fetchApi<ContactView[]>(`/api/contacts?${params.toString()}`);
      setContacts(list);
      setError(null);
    } catch (loadError) {
      setError(messageFrom(loadError, "No se pudo cargar el directorio de contactos."));
    } finally {
      setLoading(false);
    }
  }, [search, stage]);

  const loadOptions = useCallback(async () => {
    try {
      const [list, agentList] = await Promise.all([
        fetchApi<ContactView[]>("/api/contacts?limit=500"),
        fetchApi<AgentView[]>("/api/agents"),
      ]);
      setAllContacts(list);
      setAgents(agentList);
    } catch {
      // El directorio filtrado sigue funcionando aunque falluen las opciones.
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void loadOptions();
  }, [loadOptions]);

  const stageOptions = useMemo(
    () => [...new Set(allContacts.map((contact) => contact.lifecycleStage))].filter(Boolean).sort(),
    [allContacts],
  );

  async function handleSaved(result: ContactSaveResult) {
    setSelected(result.contact);
    setShowForm(false);
    setNotice(null);
    if (result.possibleDuplicates.length > 0) {
      const found = await Promise.all(
        result.possibleDuplicates.map((id) =>
          fetchApi<ContactView>(`/api/contacts/${id}`).catch(() => null),
        ),
      );
      setDuplicates(found.filter((item): item is ContactView => item !== null));
    } else {
      setDuplicates([]);
      setNotice("Contacto guardado correctamente.");
    }
    void load();
    void loadOptions();
  }

  async function handleDelete() {
    if (!pendingDelete) return;
    setDeleting(true);
    setError(null);
    try {
      await fetchApi<{ id: string; deleted: boolean }>(`/api/contacts/${pendingDelete.id}`, {
        method: "DELETE",
      });
      if (selected?.id === pendingDelete.id) setSelected(null);
      setDuplicates([]);
      setPendingDelete(null);
      setNotice("Contacto eliminado.");
      void load();
      void loadOptions();
    } catch (deleteError) {
      setError(messageFrom(deleteError, "No se pudo eliminar el contacto."));
    } finally {
      setDeleting(false);
    }
  }

  function handleOpportunity(_opportunity: OpportunityView) {
    setNotice("Oportunidad creada y vinculada al contacto.");
  }

  return (
    <AppShell>
      <PageHeader
        eyebrow="Directorio"
        title="Contactos"
        description="Personas que han escrito a tus canales, con su historial, notas internas y oportunidades."
      >
        <Badge className="!px-3 !py-1.5 !text-xs">
          <Users size={13} strokeWidth={1.75} aria-hidden="true" />
          <span className="tabular">{contacts.length} contactos</span>
        </Badge>
        <button type="button" onClick={() => { setDuplicates([]); setShowForm(true); }} className="btn-primary">
          <Plus size={15} strokeWidth={1.75} aria-hidden="true" />
          Nuevo contacto
        </button>
      </PageHeader>

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {notice ? <p className="mb-4 text-[0.8125rem] text-success">{notice}</p> : null}

      {duplicates.length > 0 ? (
        <div
          role="status"
          className="mb-5 rounded-lg border border-warning/25 bg-warning/5 px-4 py-3 text-[0.8125rem] text-text"
        >
          <p className="flex items-center gap-2 font-semibold">
            <AlertTriangle size={16} strokeWidth={1.75} className="text-warning" aria-hidden="true" />
            Posibles duplicados detectados
          </p>
          <p className="mt-1 text-muted">
            El contacto se guardó, pero estos registros coinciden por nombre, correo o teléfono. Revísalos antes de seguir.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {duplicates.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => { setSelected(item); setDuplicates([]); }}
                className="btn-secondary"
              >
                {item.displayName} · {item.email ?? item.phone ?? "sin datos"}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className={clsx("grid gap-5", selected ? "xl:grid-cols-[minmax(0,1fr)_360px]" : "grid-cols-1")}>
        <section className="surface min-w-0 overflow-hidden" aria-label="Tabla de contactos">
          <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-4">
            <div className="relative min-w-[200px] flex-1">
              <Search size={16} strokeWidth={1.75} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
              <label htmlFor="buscar-contactos" className="sr-only">
                Buscar contactos en el servidor
              </label>
              <input
                id="buscar-contactos"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Buscar por nombre, correo o teléfono"
                className="input pl-9"
              />
            </div>
            <div className="w-full sm:w-48">
              <label htmlFor="filtro-etapa" className="sr-only">
                Filtrar por etapa
              </label>
              <select
                id="filtro-etapa"
                className="input"
                value={stage}
                onChange={(event) => setStage(event.target.value)}
              >
                <option value="">Todas las etapas</option>
                {stageOptions.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {loading ? (
            <LoadingState label="Cargando contactos…" />
          ) : contacts.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No hay contactos que mostrar"
              description="Ajusta la búsqueda o añade un contacto manualmente al directorio."
              action={
                <button
                  type="button"
                  onClick={() => { setDuplicates([]); setShowForm(true); }}
                  className="btn-secondary"
                >
                  <Plus size={15} strokeWidth={1.75} aria-hidden="true" />
                  Nuevo contacto
                </button>
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-border bg-surface-2">
                    <th scope="col" className="eyebrow px-4 py-3 font-normal">Nombre</th>
                    <th scope="col" className="eyebrow px-4 py-3 font-normal">Correo</th>
                    <th scope="col" className="eyebrow px-4 py-3 font-normal">Teléfono</th>
                    <th scope="col" className="eyebrow px-4 py-3 font-normal">Etapa</th>
                    <th scope="col" className="eyebrow px-4 py-3 text-right font-normal">Conversaciones</th>
                  </tr>
                </thead>
                <tbody>
                  {contacts.map((contact) => {
                    const active = selected?.id === contact.id;
                    return (
                      <tr
                        key={contact.id}
                        onClick={() => setSelected(contact)}
                        className={clsx(
                          "cursor-pointer border-b border-border last:border-0 transition-colors",
                          active ? "bg-accent/6" : "hover:bg-surface-2",
                        )}
                      >
                        <td className="px-4 py-3.5">
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              setSelected(contact);
                            }}
                            className="font-medium text-text hover:text-accent hover:underline"
                            aria-label={`Ver ficha de ${contact.displayName}`}
                          >
                            {contact.displayName}
                          </button>
                        </td>
                        <td className="px-4 py-3.5 font-mono text-xs text-muted">{contact.email ?? "—"}</td>
                        <td className="px-4 py-3.5 font-mono text-xs text-muted">{contact.phone ?? "—"}</td>
                        <td className="px-4 py-3.5"><Badge>{contact.lifecycleStage}</Badge></td>
                        <td className="tabular px-4 py-3.5 text-right text-text">{contact.conversationCount}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {selected ? (
          <ContactDetails
            key={selected.id}
            contact={selected}
            stageOptions={stageOptions}
            contacts={allContacts}
            agents={agents}
            onClose={() => setSelected(null)}
            onEdit={() => setShowForm(true)}
            onDelete={() => setPendingDelete(selected)}
            onSaved={(result) => { void handleSaved(result); }}
            onOpportunityCreated={handleOpportunity}
          />
        ) : null}
      </div>

      {showForm ? (
        <ContactForm
          contact={selected}
          stageOptions={stageOptions}
          onClose={() => setShowForm(false)}
          onSaved={(result) => { void handleSaved(result); }}
        />
      ) : null}

      {pendingDelete ? (
        <ConfirmDialog
          title="Eliminar contacto"
          description={`Se eliminará ${pendingDelete.displayName} del directorio. Esta acción no se puede deshacer.`}
          confirmLabel="Eliminar contacto"
          busy={deleting}
          onConfirm={() => void handleDelete()}
          onCancel={() => setPendingDelete(null)}
        />
      ) : null}
    </AppShell>
  );
}
